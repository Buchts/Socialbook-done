import { EventEmitter } from 'node:events';
import { Types } from 'mongoose';
import amqplib = require('amqplib');
import { CommentNotificationRelay } from '../comments/comment-notification-relay.service';
import { NotificationConsumer } from '../notifications/notification-consumer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueService } from '../queue/queue.service';

jest.mock('amqplib', () => ({ connect: jest.fn() }));

describe('comment notification delivery', () => {
  const id = new Types.ObjectId();
  const pending = { _id: id, reviewId: 'review', user: 'reader', notificationTarget: 'author' };
  const payload = { commentId: id.toString(), reviewId: 'review', user: 'reader', targetUser: 'author' };
  const originalUrl = process.env.RABBITMQ_URL;

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.RABBITMQ_URL;
    else process.env.RABBITMQ_URL = originalUrl;
    jest.clearAllMocks();
  });

  it('keeps the comment pending through a broker failure and clears it on confirmation', async () => {
    const comments = {
      pendingNotifications: jest.fn().mockResolvedValue([pending]),
      markNotificationPublished: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { configured: true, publishReviewCommented: jest.fn().mockRejectedValueOnce(new Error('Broker down')).mockResolvedValue(true) };
    const relay = new CommentNotificationRelay(comments as any, queue as any);
    await relay.flush();
    expect(comments.markNotificationPublished).not.toHaveBeenCalled();
    await relay.flush();
    expect(queue.publishReviewCommented).toHaveBeenLastCalledWith(payload, id.toString());
    expect(comments.markNotificationPublished).toHaveBeenCalledWith(id);
  });

  it('parks an invalid comment event instead of blocking later comments', async () => {
    const second = { ...pending, _id: new Types.ObjectId() };
    const comments = {
      pendingNotifications: jest.fn().mockResolvedValue([pending, second]),
      markNotificationPublished: jest.fn().mockResolvedValue(undefined),
      markNotificationFailed: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { configured: true, publishReviewCommented: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true) };
    const relay = new CommentNotificationRelay(comments as any, queue as any);
    await relay.flush();
    expect(comments.markNotificationFailed).toHaveBeenCalledWith(pending._id);
    expect(comments.markNotificationPublished).toHaveBeenCalledWith(second._id);
  });

  it('uses a stable message identifier, acknowledges only after delivery and dead-letters invalid input', async () => {
    process.env.RABBITMQ_URL = 'amqp://local-test';
    const channel = Object.assign(new EventEmitter(), {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      prefetch: jest.fn(),
      consume: jest.fn(),
      publish: jest.fn((_exchange, _topic, _body, _options, confirm) => confirm(null)),
      ack: jest.fn(),
      nack: jest.fn(),
    });
    const connection = Object.assign(new EventEmitter(), {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
    });
    (amqplib.connect as jest.Mock).mockResolvedValue(connection);

    const queue = new QueueService();
    await expect(queue.publishReviewCommented(payload, id.toString())).resolves.toBe(true);
    await expect(queue.publishReviewCommented({}, id.toString())).resolves.toBe(false);
    expect(channel.publish).toHaveBeenCalledWith('socialbook.events', 'review.commented', expect.any(Buffer),
      expect.objectContaining({ persistent: true, messageId: id.toString() }), expect.any(Function));

    let finishWrite!: () => void;
    const handle = jest.fn().mockImplementation(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
    const consumer = queue.startNotificationConsumer(handle);
    await new Promise((resolve) => setImmediate(resolve));
    const receive = channel.consume.mock.calls[0][1] as (message: unknown) => void;
    receive(null);
    const message = {
      fields: { routingKey: 'review.commented' },
      properties: { messageId: id.toString() },
      content: Buffer.from(JSON.stringify(payload)),
    };
    receive(message);
    expect(handle).toHaveBeenCalledWith('review.commented', id.toString(), payload);
    expect(channel.ack).not.toHaveBeenCalled();
    finishWrite();
    await new Promise((resolve) => setImmediate(resolve));
    expect(channel.ack).toHaveBeenCalledWith(message);
    const invalid = { ...message, content: Buffer.from('{}') };
    receive(invalid);
    expect(channel.nack).toHaveBeenCalledWith(invalid, false, false);
    const redelivered = { ...message, fields: { routingKey: 'review.commented', redelivered: true } };
    handle.mockRejectedValueOnce(new Error('Database unreachable'));
    receive(redelivered);
    await new Promise((resolve) => setImmediate(resolve));
    expect(channel.nack).toHaveBeenCalledWith(redelivered, false, false);
    channel.emit('close');
    await consumer;
    await queue.onModuleDestroy();
  });

  it('stores the recipient and uses an idempotent upsert for deliveries and replays', async () => {
    const exec = jest.fn().mockResolvedValue(undefined).mockRejectedValueOnce({ code: 11000 });
    const model = { updateOne: jest.fn().mockReturnValue({ exec }) };
    const notifications = new NotificationsService(model as any);
    const consumer = new NotificationConsumer({ configured: false } as any, notifications);
    consumer.onModuleInit();
    await consumer.handleEvent('review.commented', id.toString(), payload);
    await consumer.handleEvent('review.commented', id.toString(), { ...payload, parentCommentId: 'parent' });
    await consumer.handleEvent('booklist.updated', 'list-event', {
      targetUser: 'reader', ownerId: 'author', message: 'updated a list', booklistId: 'list',
    });
    expect(model.updateOne).toHaveBeenCalledWith({ sourceEventId: id.toString() }, {
      $setOnInsert: expect.objectContaining({ actor: 'reader', user: 'author', read: false, type: 'review.commented' }),
    }, { upsert: true, timestamps: false });
    exec.mockRejectedValueOnce(new Error('Database unreachable'));
    await expect(consumer.handleEvent('review.commented', id.toString(), payload)).rejects.toThrow('Database unreachable');
    consumer.onModuleDestroy();
  });

  it('does not silently clear pending events when no broker is configured', async () => {
    delete process.env.RABBITMQ_URL;
    const queue = new QueueService();
    await expect(queue.publishReviewCommented(payload, id.toString())).resolves.toBe(false);
    const comments = {
      pendingNotifications: jest.fn().mockResolvedValue([pending]),
      markNotificationPublished: jest.fn(),
    };
    const relay = new CommentNotificationRelay(comments as any, queue);
    relay.onModuleInit();
    await relay.flush();
    relay.onModuleDestroy();
    expect(comments.markNotificationPublished).not.toHaveBeenCalled();
  });
});
