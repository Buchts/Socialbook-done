import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import amqplib = require('amqplib');
import { QueueService } from '../src/queue/queue.service';
import { validateAgainstSchema } from '../src/schema/schema-validator';

jest.mock('amqplib', () => ({ connect: jest.fn() }));

const review = {
  id: 'r1', user: 'alice', action: 'reviewed', book: 'Example Book',
  rating: 4, review: 'A good book', status: 'review',
  created_at: '2026-01-01T12:00:00Z',
};
const comment = {
  reviewId: 'r1', commentId: 'c1', user: 'bob', message: 'Great review',
  targetUser: 'alice',
};
const booklist = {
  ownerId: 'alice', targetUser: 'bob', booklistId: 'b1',
  booklistName: 'My Books', action: 'created' as const, message: 'New booklist',
};
const importRequest = { query: 'Example Book', source: 'example', requestedBy: 'alice' };
const notification = { targetUser: 'alice', actor: 'bob', message: 'New comment' };

type Payload = Record<string, unknown>;
const contracts: Array<{
  path: string; valid: Payload; required: string[]; invalid: Payload;
}> = [
  { path: 'api/create-notification-request.schema.json', valid: notification,
    required: ['targetUser'], invalid: { targetUser: '' } },
  { path: 'events/review-created.schema.json', valid: review,
    required: ['user', 'action', 'book', 'rating', 'review', 'status', 'created_at'],
    invalid: { rating: 6 } },
  { path: 'events/review-commented.schema.json', valid: comment,
    required: ['reviewId', 'commentId', 'user', 'message', 'targetUser'],
    invalid: { message: 123 } },
  { path: 'events/booklist-updated.schema.json', valid: booklist,
    required: ['ownerId', 'targetUser', 'booklistId', 'booklistName', 'action', 'message'],
    invalid: { action: 'unknown' } },
  { path: 'events/import-requested.schema.json', valid: importRequest,
    required: ['query'], invalid: { query: '' } },
];

describe('Production JSON schema contracts', () => {
  describe.each(contracts)('$path', ({ path, valid, required, invalid }) => {
    it('accepts a valid payload using the actual schema file', () => {
      expect(validateAgainstSchema(path, valid)).toEqual({ valid: true });
    });
    it.each(required)('rejects missing required field %s', field => {
      const payload = { ...valid };
      delete payload[field];
      expect(validateAgainstSchema(path, payload)).toEqual({
        valid: false, error: `${field} is required`,
      });
    });
    it('rejects invalid field values', () => {
      expect(validateAgainstSchema(path, { ...valid, ...invalid }))
        .toMatchObject({ valid: false });
    });
    it('rejects undeclared properties', () => {
      expect(validateAgainstSchema(path, { ...valid, unexpected: true }))
        .toEqual({ valid: false, error: 'unexpected is not allowed' });
    });
  });
  it.each([0, 6, '4'])('rejects invalid review rating %p', rating => {
    expect(validateAgainstSchema('events/review-created.schema.json', { ...review, rating }))
      .toMatchObject({ valid: false });
  });
  it('rejects a wrong review event action', () => {
    expect(validateAgainstSchema('events/review-created.schema.json', { ...review, action: 'deleted' }))
      .toMatchObject({ valid: false });
  });
  it('rejects an invalid review timestamp', () => {
    expect(validateAgainstSchema('events/review-created.schema.json', { ...review, created_at: 'invalid' }))
      .toMatchObject({ valid: false });
  });
  it.todo('reject explicit null for optional non-nullable schema properties');
});

describe('QueueService producer contracts (mocked broker)', () => {
  const originalEnv = process.env;
  let service: QueueService;
  let channel: {
    assertExchange: jest.Mock; assertQueue: jest.Mock; bindQueue: jest.Mock;
    consume: jest.Mock; publish: jest.Mock; ack: jest.Mock; nack: jest.Mock; close: jest.Mock;
  };
  let connection: { createChannel: jest.Mock; close: jest.Mock };
  let consumers: Map<string, (msg: unknown) => void>;

  beforeEach(async () => {
    process.env = { ...originalEnv, RABBITMQ_URL: 'amqp://localhost:5672' };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    consumers = new Map();
    channel = {
      assertExchange: jest.fn().mockResolvedValue({}),
      assertQueue: jest.fn().mockResolvedValue({}),
      bindQueue: jest.fn().mockResolvedValue({}),
      consume: jest.fn().mockImplementation(async (name: string, handler: (msg: unknown) => void) => {
        consumers.set(name, handler);
        return { consumerTag: name };
      }),
      publish: jest.fn().mockReturnValue(true),
      ack: jest.fn(), nack: jest.fn(), close: jest.fn().mockResolvedValue(undefined),
    };
    connection = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
    };
    (amqplib.connect as unknown as jest.Mock).mockResolvedValue(connection);
    service = new QueueService();
    await service.onModuleInit();
  });
  afterEach(async () => {
    try { await service.onModuleDestroy(); }
    finally { process.env = originalEnv; }
  });

  it('declares a durable topic exchange and expected queue bindings', () => {
    expect(amqplib.connect).toHaveBeenCalledWith('amqp://localhost:5672');
    expect(channel.assertExchange).toHaveBeenCalledWith('socialbook.events', 'topic', { durable: true });
    const bindings = [
      ['notifications', 'review.created'], ['notifications', 'booklist.updated'],
      ['recommendations', 'review.created'], ['feed-fanout', 'review.created'],
      ['imports', 'import.requested'], ['comments', 'review.commented'],
    ];
    for (const [queue, routingKey] of bindings) {
      expect(channel.assertQueue).toHaveBeenCalledWith(`socialbook.${queue}`, { durable: true });
      expect(channel.bindQueue).toHaveBeenCalledWith(`socialbook.${queue}`, 'socialbook.events', routingKey);
    }
  });

  // Deliberately pass untrusted input through the public producer API to exercise
  // runtime validation independently of TypeScript's compile-time types.
  const publishers: Array<{
    key: string; payload: Payload; invalid: Payload;
    send: (queue: QueueService, payload: any) => Promise<unknown>;
  }> = [
    { key: 'review.created', payload: review, invalid: { ...review, rating: 0 },
      send: (q, p) => q.publishReviewCreated(p) },
    { key: 'review.commented', payload: comment, invalid: { ...comment, targetUser: '' },
      send: (q, p) => q.publishReviewCommented(p) },
    { key: 'booklist.updated', payload: booklist, invalid: { ...booklist, action: 'unknown' },
      send: (q, p) => q.publishBooklistUpdated(p) },
    { key: 'import.requested', payload: importRequest, invalid: { ...importRequest, query: '' },
      send: (q, p) => q.enqueueImport(p) },
  ];
  describe.each(publishers)('$key', ({ key, payload, invalid, send }) => {
    it('publishes the schema-valid payload with the expected routing key', async () => {
      await send(service, payload);
      expect(channel.publish).toHaveBeenCalledTimes(1);
      expect(channel.publish).toHaveBeenCalledWith('socialbook.events', key,
        Buffer.from(JSON.stringify(payload)), { persistent: true });
    });
    it('does not publish an invalid payload', async () => {
      await send(service, invalid);
      expect(channel.publish).not.toHaveBeenCalled();
    });
  });
  it.each([
    ['notifications', { ...review, rating: 0 }],
    ['notifications', { ...booklist, targetUser: '' }],
    ['recommendations', { ...review, rating: 0 }],
    ['feed-fanout', { ...review, rating: 0 }],
    ['comments', { ...comment, message: '' }],
    ['imports', { query: '' }],
  ])('rejects invalid messages received by %s', (name, payload) => {
    const handler = consumers.get(`socialbook.${name}`);
    expect(handler).toBeDefined();
    const message = { content: Buffer.from(JSON.stringify(payload)) };
    handler!(message);
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });
  it('rejects malformed JSON received by the import consumer', () => {
    const message = { content: Buffer.from('{ invalid JSON') };
    consumers.get('socialbook.imports')!(message);
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });
  it.todo('confirms delivery and recovers after broker failure');
  it.todo('acknowledges valid messages only after durable business processing');
});


describe('RabbitMQ configuration security', () => {
  it('does not connect without an explicit broker URL', async () => {
    const originalEnv = process.env;
    try {
      process.env = { ...originalEnv };
      delete process.env.RABBITMQ_URL;
      const warning = jest.spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const service = new QueueService();
      await service.onModuleInit();
      expect(amqplib.connect).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining('RABBITMQ_URL'),
      );
    } finally {
      process.env = originalEnv;
    }
  });
});
