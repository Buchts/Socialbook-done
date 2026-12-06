import 'reflect-metadata';

import { Global, INestApplication, Module } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request = require('supertest');

import { applyCommonAppMiddleware } from '../src/apps/app-bootstrap';
import { NotificationsApiModule } from '../src/apps/notifications/notifications.module';
import { DatabaseModule } from '../src/database/database.module';
import { Notification } from '../src/notifications/notification.schema';
import { startJwtFixture } from './helpers/http-jwt';

const connectionToken = getConnectionToken();

@Global()
@Module({
  providers: [{ provide: connectionToken, useValue: {} }],
  exports: [connectionToken],
})
class TestDatabaseModule {}

const aliceId = '507f1f77bcf86cd799439011';
const bobId = '507f1f77bcf86cd799439012';
const unknownId = '507f1f77bcf86cd799439013';
const originalEnv = process.env;

type FixtureNotification = {
  _id: string;
  user: string;
  message: string;
  read: boolean;
};

const notificationModel = {
  find: jest.fn(),
  findOneAndUpdate: jest.fn(),
  create: jest.fn(),
};

describe('Notifications API module authorization', () => {
  let app: INestApplication;
  let jwt: Awaited<ReturnType<typeof startJwtFixture>>;
  let rows: FixtureNotification[];
  let authorization: Record<
    'alice' | 'bob' | 'admin' | 'invalid' | 'roleless' | 'malformed' | 'workload',
    string
  >;

  const api = () => request(app.getHttpServer());
  const markReadPath = (id: string) => `/api/notifications/${id}/read`;

  beforeAll(async () => {
    jwt = await startJwtFixture();
    process.env = { ...originalEnv, ...jwt.env };
    const user = { roles: ['user'] };
    authorization = {
      alice: await jwt.authorization('alice-subject', {
        preferred_username: 'alice',
        realm_access: user,
      }),
      bob: await jwt.authorization('bob-subject', {
        preferred_username: 'bob',
        realm_access: user,
      }),
      admin: await jwt.authorization('admin-subject', {
        preferred_username: 'admin',
        realm_access: { roles: ['admin'] },
      }),
      invalid: await jwt.authorization('alice-subject', {
        preferred_username: 'alice',
        realm_access: user,
        aud: 'wrong-audience',
      }),
      roleless: await jwt.authorization('alice-subject', { preferred_username: 'alice' }),
      malformed: await jwt.authorization('alice-subject', {
        preferred_username: 'alice',
        realm_access: { roles: ['user', 42] },
      }),
      workload: await jwt.authorization('synthetic-workload-subject', { azp: 'synthetic-workload' }),
    };

    const moduleRef = await Test.createTestingModule({ imports: [NotificationsApiModule] })
      .overrideModule(DatabaseModule).useModule(TestDatabaseModule)
      .overrideProvider(getModelToken(Notification.name)).useValue(notificationModel)
      .compile();

    app = moduleRef.createNestApplication();
    applyCommonAppMiddleware(app, {
      title: 'Socialbook Notifications API',
      description: 'Notifications service',
      path: 'api/docs/notifications',
    }, 'notifications');
    await app.init();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      process.env = originalEnv;
      await jwt?.close();
    }
  });

  beforeEach(() => {
    rows = [
      { _id: aliceId, user: 'alice', message: 'Alice’s notification', read: false },
      { _id: bobId, user: 'bob', message: 'Bob’s notification', read: false },
    ];

    notificationModel.find.mockImplementation((filter: { user: string }) => ({
      sort: () => ({
        limit: () => ({
          lean: () => ({ exec: async () => rows.filter(row => row.user === filter.user) }),
        }),
      }),
    }));

    notificationModel.findOneAndUpdate.mockImplementation((
      filter: { _id: string; user: string },
      update: { $set: { read: boolean } },
    ) => ({
      lean: () => ({
        exec: async () => {
          const row = rows.find(candidate => candidate._id === filter._id && candidate.user === filter.user);
          if (!row) return null;
          Object.assign(row, update.$set);
          return row;
        },
      }),
    }));

    notificationModel.create.mockImplementation(async (fields: Omit<FixtureNotification, '_id'>) => {
      const row = { ...fields, _id: 'unexpected-notification' };
      rows.push(row);
      return { toObject: () => row };
    });
  });

  it.each(['anonymous', 'alice', 'admin', 'workload'] as const)(
    'leaves the former POST writer unregistered for %s and performs no insert',
    async caller => {
      const call = api().post('/api/internal/notifications').send({
        targetUser: 'alice',
        actor: 'bob',
        message: 'Former writer test',
      });
      if (caller !== 'anonymous') call.set('Authorization', authorization[caller]);

      await call.expect(404);

      expect(notificationModel.create).not.toHaveBeenCalled();
      expect(notificationModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(rows).toHaveLength(2);
    },
  );

  it.each([
    ['anonymous', 401],
    ['invalid', 401],
    ['roleless', 403],
    ['malformed', 403],
  ] as const)('rejects %s credentials on both protected operations', async (caller, status) => {
    const list = api().get('/api/notifications');
    const markRead = api().post(markReadPath(aliceId));
    if (caller !== 'anonymous') {
      list.set('Authorization', authorization[caller]);
      markRead.set('Authorization', authorization[caller]);
    }

    await list.expect(status);
    await markRead.expect(status);
    expect(notificationModel.find).not.toHaveBeenCalled();
    expect(notificationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each(['alice', 'bob', 'admin'] as const)('returns only %s’s own notifications', async recipient => {
    const ownRows = rows.filter(row => row.user === recipient);

    await api().get('/api/notifications').set('Authorization', authorization[recipient])
      .expect(200).expect({ notifications: ownRows });
    expect(notificationModel.find).toHaveBeenCalledWith({ user: recipient });
  });

  it('lets a recipient mark their own notification read repeatedly', async () => {
    const expected = { ...rows[0], read: true };
    for (let attempt = 0; attempt < 2; attempt++) {
      await api().post(markReadPath(aliceId)).set('Authorization', authorization.alice)
        .expect(201).expect(expected);
    }

    expect(rows[0]).toEqual(expected);
    expect(rows[1].read).toBe(false);
    expect(notificationModel.create).not.toHaveBeenCalled();
  });

  it.each(['bob', 'admin'] as const)('conceals the other recipient’s notification from %s', async viewer => {
    const { body: inaccessible } = await api().post(markReadPath(aliceId))
      .set('Authorization', authorization[viewer]).expect(404);
    const { body: missing } = await api().post(markReadPath(unknownId))
      .set('Authorization', authorization[viewer]).expect(404);

    expect(inaccessible).toEqual(missing);
    expect(notificationModel.findOneAndUpdate).toHaveBeenNthCalledWith(
      1, { _id: aliceId, user: viewer }, { $set: { read: true } }, { new: true },
    );
    expect(rows.every(row => row.read === false)).toBe(true);
  });

  it.each(['/api/health', '/api/notifications/health'])('serves %s without authentication', async path => {
    const { body } = await api().get(path).expect(200);
    expect(body).toMatchObject({ status: 'ok', service: 'notifications' });
  });

  it('publishes the retained routes and no notification creation operation in OpenAPI', async () => {
    const { body } = await api().get('/api/docs/notifications-json')
      .expect(200).expect('Content-Type', /json/);

    expect(body.paths['/api/internal/notifications']).toBeUndefined();
    expect(body.paths['/api/notifications']).toHaveProperty('get');
    expect(body.paths['/api/health']).toHaveProperty('get');
    expect(body.paths['/api/notifications/health']).toHaveProperty('get');

    const postPaths = Object.entries(body.paths)
      .filter(([, operation]) => Object.prototype.hasOwnProperty.call(operation, 'post'))
      .map(([path]) => path);
    expect(postPaths).toEqual(['/api/notifications/{notificationId}/read']);
  });
});
