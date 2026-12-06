import 'reflect-metadata';

import {
  INestApplication,
  Provider,
  Type,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import request = require('supertest');

import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { exportJWK, generateKeyPair, JWTPayload, SignJWT } from 'jose';

import { applyCommonAppMiddleware }
  from '../src/apps/app-bootstrap';

import { UsersController }
  from '../src/apps/users/users.controller';

import { ReviewsController }
  from '../src/apps/reviews/reviews.controller';

import { SocialController }
  from '../src/apps/social/social.controller';

import { BooklistsController }
  from '../src/booklists/booklists.controller';

import { NotificationsController }
  from '../src/apps/notifications/notifications.controller';

import { KeycloakAuthGuard }
  from '../src/auth/keycloak.guard';

import { RolesGuard }
  from '../src/auth/roles.guard';

import { KeycloakAdminService }
  from '../src/auth/keycloak-admin.service';

import { ProfilesService }
  from '../src/profiles/profiles.service';

import { AppService }
  from '../src/app.service';

import { QueueService }
  from '../src/queue/queue.service';

import { FriendsService }
  from '../src/friends/friends.service';

import { BooklistsClientService }
  from '../src/apps/social/booklists-client.service';

import { BooklistsService }
  from '../src/booklists/booklists.service';

import { NotificationsService }
  from '../src/notifications/notifications.service';

const originalEnv = process.env;

const realm = 'Userenter';
const audience = 'socialbook-api';
const clientId = 'socialbook';
const keyId = 'endpoint-test-key';

const claims = {
  user: { realm_access: { roles: ['user'] } },
  admin: { realm_access: { roles: ['admin'] } },
  noUsername: { preferred_username: undefined, realm_access: { roles: ['user'] } },
  noRoles: {},
  clientAdmin: { resource_access: { [clientId]: { roles: ['admin'] } } },
  unrelatedAdmin: { resource_access: { other: { roles: ['admin'] } } },
  malformedAdmin: { realm_access: { roles: ['admin', 42] } },
  invalid: { aud: 'other-api' },
} satisfies Record<string, JWTPayload>;

type TokenName = keyof typeof claims;

const applications: INestApplication[] = [];

const adminService = {
  findUserByUsername: jest.fn().mockResolvedValue({ username: 'bob' }),
  searchUsers: jest.fn().mockResolvedValue([
    { username: 'bob' },
  ]),
  setUserEnabled: jest.fn().mockResolvedValue(true),
  deleteUserByUsername: jest.fn().mockResolvedValue(true),
};

const profilesService = {
  findByUsername: jest.fn().mockResolvedValue(null),
  upsertImage: jest.fn(),
};

const appService = {
  getFeed: jest.fn().mockResolvedValue([]),
  getBookDetails: jest.fn().mockResolvedValue({ book: 'TestBook', reviews: [] }),
  health: jest.fn().mockReturnValue({ status: 'ok' }),
  addBookReview: jest.fn(),
  addReviewComment: jest.fn().mockResolvedValue(null),
};

const friendsService = {
  addFriend: jest.fn(),
  listFriends: jest.fn().mockResolvedValue([]),
};

const booklistsService = {
  searchPublicLists: jest.fn().mockResolvedValue([]),
  create: jest.fn().mockResolvedValue({
    name: 'My Books',
    ownerId: 'alice',
  }),
  addItem: jest.fn(),
};

const notificationsService = {
  listByUser: jest.fn().mockResolvedValue([]),
  markRead: jest.fn().mockResolvedValue(null),
};

async function createApp(
  controller: Type<unknown>,
  providers: Provider[],
  serviceName: string,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [controller],
    providers: [
      KeycloakAuthGuard,
      RolesGuard,
      ...providers,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();

  applications.push(app);

  applyCommonAppMiddleware(
    app,
    {
      title: serviceName,
      description: 'Endpoint tests',
      path: 'docs',
    },
    serviceName,
  );

  await app.init();

  return app;
}

describe('Socialbook HTTP endpoints', () => {
  const authorization = {} as Record<TokenName, string>;
  let jwksServer: Server;
  let users: INestApplication;
  let reviews: INestApplication;
  let social: INestApplication;
  let booklists: INestApplication;
  let notifications: INestApplication;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...await exportJWK(publicKey), alg: 'RS256', kid: keyId };
    jwksServer = createServer((req, res) => {
      if (req.url !== `/realms/${realm}/protocol/openid-connect/certs`) {
        res.writeHead(404).end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((resolve, reject) => {
      jwksServer.once('error', reject);
      jwksServer.listen(0, '127.0.0.1', resolve);
    });

    const { port } = jwksServer.address() as AddressInfo;
    const keycloakUrl = `http://127.0.0.1:${port}`;
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: keycloakUrl,
      KEYCLOAK_REALM: realm,
      KEYCLOAK_PUBLIC_CLIENT_ID: clientId,
      KEYCLOAK_AUDIENCE: audience,
    };

    for (const tokenName of Object.keys(claims) as TokenName[]) {
      const token = await new SignJWT({
        typ: 'Bearer',
        azp: clientId,
        aud: audience,
        preferred_username: 'alice',
        ...claims[tokenName],
      })
        .setIssuer(`${keycloakUrl}/realms/${realm}`)
        .setSubject('alice-id')
        .setIssuedAt()
        .setExpirationTime('5m')
        .setProtectedHeader({ alg: 'RS256', kid: keyId })
        .sign(privateKey);
      authorization[tokenName] = `Bearer ${token}`;
    }

    users = await createApp(
      UsersController,
      [
        {
          provide: KeycloakAdminService,
          useValue: adminService,
        },
        {
          provide: ProfilesService,
          useValue: profilesService,
        },
      ],
      'users',
    );

    reviews = await createApp(
      ReviewsController,
      [
        {
          provide: AppService,
          useValue: appService,
        },
      ],
      'reviews',
    );

    social = await createApp(
      SocialController,
      [
        {
          provide: FriendsService,
          useValue: friendsService,
        },
        {
          provide: BooklistsClientService,
          useValue: {},
        },
      ],
      'social',
    );

    booklists = await createApp(
      BooklistsController,
      [
        {
          provide: BooklistsService,
          useValue: booklistsService,
        },
      ],
      'booklists',
    );

    notifications = await createApp(
      NotificationsController,
      [
        {
          provide: NotificationsService,
          useValue: notificationsService,
        },
      ],
      'notifications',
    );
  });

  it('does not expose the legacy password login endpoint', async () => {
    await request(users.getHttpServer())
      .post('/api/login')
      .send({ username: 'alice', password: 'synthetic-password' })
      .expect(404);
  });

  afterAll(async () => {
    try {
      await Promise.all(
        applications.map(app => app.close()),
      );
    } finally {
      process.env = originalEnv;
      if (jwksServer?.listening) {
        await new Promise<void>((resolve, reject) => {
          jwksServer.close(error => error ? reject(error) : resolve());
        });
      }
    }
  });

  describe.each([
    {
      service: 'Users',
      operation: () => request(users.getHttpServer()).get('/api/users?search=bob'),
      status: 200,
      dependency: adminService.searchUsers,
    },
    {
      service: 'Reviews',
      operation: () => request(reviews.getHttpServer()).get('/api/feed'),
      status: 200,
      dependency: appService.getFeed,
    },
    {
      service: 'Social',
      operation: () => request(social.getHttpServer()).get('/api/friends'),
      status: 200,
      dependency: friendsService.listFriends,
    },
    {
      service: 'Booklists',
      operation: () => request(booklists.getHttpServer()).post('/api/booklists')
        .send({ name: 'My Books' }),
      status: 201,
      dependency: booklistsService.create,
    },
    {
      service: 'Notifications',
      operation: () => request(notifications.getHttpServer()).get('/api/notifications'),
      status: 200,
      dependency: notificationsService.listByUser,
    },
  ])('$service ordinary realm-role policy', ({ operation, status, dependency }) => {
    it.each([
      ['anonymous', 401],
      ['invalid', 401],
      ['noRoles', 403],
    ] as const)('rejects %s credentials before delegating', async (token, denialStatus) => {
      const call = operation();
      if (token !== 'anonymous') {
        call.set('Authorization', authorization[token]);
      }

      await call.expect(denialStatus);
      expect(dependency).not.toHaveBeenCalled();
    });

    it.each(['user', 'admin'] as const)('admits realm %s', async role => {
      await operation().set('Authorization', authorization[role]).expect(status);
      expect(dependency).toHaveBeenCalledTimes(1);
    });
  });

  describe.each([
    {
      route: 'POST /api/admin/users/:username/enabled',
      operation: () => request(users.getHttpServer())
        .post('/api/admin/users/bob/enabled').send({ enabled: false }),
      status: 201,
      mutation: adminService.setUserEnabled,
      targetArgs: ['bob', false],
    },
    {
      route: 'DELETE /api/admin/users/:username',
      operation: () => request(users.getHttpServer()).delete('/api/admin/users/bob'),
      status: 200,
      mutation: adminService.deleteUserByUsername,
      targetArgs: ['bob'],
    },
  ])('$route realm-admin policy', ({ operation, status, mutation, targetArgs }) => {
    it.each([
      ['anonymous', 401],
      ['invalid', 401],
      ['user', 403],
      ['clientAdmin', 403],
      ['unrelatedAdmin', 403],
      ['malformedAdmin', 403],
    ] as const)('rejects %s credentials before account lookup or mutation', async (token, denialStatus) => {
      const call = operation();
      if (token !== 'anonymous') {
        call.set('Authorization', authorization[token]);
      }

      await call.expect(denialStatus);
      expect(adminService.findUserByUsername).not.toHaveBeenCalled();
      expect(adminService.setUserEnabled).not.toHaveBeenCalled();
      expect(adminService.deleteUserByUsername).not.toHaveBeenCalled();
    });

    it('admits realm admin and calls the mocked account operation', async () => {
      await operation().set('Authorization', authorization.admin)
        .expect(status).expect({ ok: true });

      expect(mutation).toHaveBeenCalledTimes(1);
      expect(mutation).toHaveBeenCalledWith(...targetArgs);
    });
  });

  describe('Catalog import realm-admin policy', () => {
    let enqueueImport: jest.SpyInstance;
    let publish: jest.SpyInstance;

    beforeEach(() => {
      enqueueImport = jest.spyOn(QueueService.prototype, 'enqueueImport');
      publish = jest.spyOn(QueueService.prototype as unknown as { publish: () => Promise<void> }, 'publish');
    });

    afterEach(() => {
      expect(enqueueImport).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it.each([
      ['anonymous', 401],
      ['invalid', 401],
      ['user', 403],
      ['clientAdmin', 403],
      ['unrelatedAdmin', 403],
      ['malformedAdmin', 403],
    ] as const)('rejects %s credentials before reaching the queue', async (token, denialStatus) => {
      const call = request(reviews.getHttpServer()).post('/api/imports')
        .send({ query: 'TestBook' });
      if (token !== 'anonymous') {
        call.set('Authorization', authorization[token]);
      }

      await call.expect(denialStatus);
    });

    it('admits realm admin past the role gate and validates input', async () => {
      await request(reviews.getHttpServer()).post('/api/imports')
        .set('Authorization', authorization.admin)
        .send({ query: '' })
        .expect(400);
    });

    it('fails closed until import admission can be confirmed', async () => {
      await request(reviews.getHttpServer()).post('/api/imports')
        .set('Authorization', authorization.admin)
        .send({ query: 'TestBook' })
        .expect(503);
    });
  });

  describe.each([
    ['public profile', () => request(users.getHttpServer()).get('/api/profile/bob')],
    ['book details', () => request(reviews.getHttpServer()).get('/api/books/TestBook')],
    ['public booklist discovery', () => request(booklists.getHttpServer()).get('/api/booklists?search=test')],
    ['Users health', () => request(users.getHttpServer()).get('/api/health')],
    ['Reviews health', () => request(reviews.getHttpServer()).get('/api/health')],
    ['Social health', () => request(social.getHttpServer()).get('/api/health')],
    ['Booklists health', () => request(booklists.getHttpServer()).get('/api/health')],
    ['Notifications health', () => request(notifications.getHttpServer()).get('/api/health')],
  ] as const)('%s', (_name, operation) => {
    it('allows anonymous access', async () => {
      await operation().expect(200);
    });
  });

  it.each([
    {
      name: 'profile image update',
      operation: () => request(users.getHttpServer()).post('/api/profile/image')
        .send({ imageUrl: 'https://example.test/avatar.png' }),
      mutation: profilesService.upsertImage,
    },
    {
      name: 'review creation',
      operation: () => request(reviews.getHttpServer()).post('/api/books/TestBook/reviews')
        .send({ rating: 4, review: 'Example review', genre: 'Fantasy' }),
      mutation: appService.addBookReview,
    },
    {
      name: 'follow creation',
      operation: () => request(social.getHttpServer()).post('/api/friends').send({ friendId: 'bob' }),
      mutation: friendsService.addFriend,
    },
    {
      name: 'notification mark-read',
      operation: () => request(notifications.getHttpServer())
        .post('/api/notifications/507f1f77bcf86cd799439011/read'),
      mutation: notificationsService.markRead,
    },
  ])('denies $name without an application realm role before calling its dependency', async ({ operation, mutation }) => {
    await operation().set('Authorization', authorization.noRoles).expect(403);
    expect(mutation).not.toHaveBeenCalled();
  });

  describe('Users service', () => {
    it('rejects user search without authentication', async () => {
      await request(users.getHttpServer())
        .get('/api/users?search=bob')
        .expect(401);

      expect(adminService.searchUsers)
        .not.toHaveBeenCalled();
    });

    it('rejects an invalid bearer token', async () => {
      await request(users.getHttpServer())
        .get('/api/users?search=bob')
        .set('Authorization', 'Bearer invalid-token')
        .expect(401);
    });

    it('rejects a regular user attempting admin deletion', async () => {
      await request(users.getHttpServer())
        .delete('/api/admin/users/bob')
        .set('Authorization', authorization.user)
        .expect(403);

      expect(adminService.deleteUserByUsername)
        .not.toHaveBeenCalled();
    });

    it('does not expose the legacy signup endpoint', async () => {
      await request(users.getHttpServer())
        .post('/api/signup')
        .send({})
        .expect(404);
    });

    it('allows authenticated user search', async () => {
      await request(users.getHttpServer())
        .get('/api/users?search=bob')
        .set('Authorization', authorization.user)
        .expect(200)
        .expect({
          users: [{ username: 'bob' }],
        });
    });
  });

  describe('Reviews service', () => {
    it('rejects an unauthenticated feed request', async () => {
      await request(reviews.getHttpServer())
        .get('/api/feed')
        .expect(401);

      expect(appService.getFeed)
        .not.toHaveBeenCalled();
    });

    it('rejects a rating outside the allowed range', async () => {
      await request(reviews.getHttpServer())
        .post('/api/books/TestBook/reviews')
        .set('Authorization', authorization.user)
        .send({
          rating: 6,
          review: 'Example review',
          genre: 'Fantasy',
        })
        .expect(400)
        .expect({ error: 'Invalid rating' });

      expect(appService.addBookReview)
        .not.toHaveBeenCalled();
    });

    it('returns 404 when a review does not exist', async () => {
      const reviewId = '507f1f77bcf86cd799439011';

      await request(reviews.getHttpServer())
        .post(`/api/reviews/${reviewId}/comments`)
        .set('Authorization', authorization.user)
        .send({ message: 'Example comment' })
        .expect(404)
        .expect({ error: 'Review not found' });

      expect(appService.addReviewComment)
        .toHaveBeenCalledWith(
          reviewId,
          'alice',
          'Example comment',
        );
    });

    it('returns the authenticated feed', async () => {
      await request(reviews.getHttpServer())
        .get('/api/feed')
        .set('Authorization', authorization.user)
        .expect(200)
        .expect([]);
    });
  });

  describe('Social service', () => {
    it('rejects unauthenticated friend requests', async () => {
      await request(social.getHttpServer())
        .get('/api/friends')
        .expect(401);
    });

    it('rejects attempts to add yourself', async () => {
      await request(social.getHttpServer())
        .post('/api/friends')
        .set('Authorization', authorization.user)
        .send({ friendId: 'alice' })
        .expect(400)
        .expect({ error: 'Cannot add yourself' });

      expect(friendsService.addFriend)
        .not.toHaveBeenCalled();
    });

    it('rejects a missing friend ID', async () => {
      await request(social.getHttpServer())
        .post('/api/friends')
        .set('Authorization', authorization.user)
        .send({})
        .expect(400);

      expect(friendsService.addFriend)
        .not.toHaveBeenCalled();
    });

    it('returns the authenticated friends list', async () => {
      await request(social.getHttpServer())
        .get('/api/friends')
        .set('Authorization', authorization.user)
        .expect(200)
        .expect({ friends: [] });

      expect(friendsService.listFriends)
        .toHaveBeenCalledWith('alice');
    });
  });

  describe('Booklists service', () => {
    it('rejects unauthenticated booklist creation', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists')
        .send({ name: 'My Books' })
        .expect(401);

      expect(booklistsService.create)
        .not.toHaveBeenCalled();
    });

    it('rejects booklist creation without a name', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists')
        .set('Authorization', authorization.user)
        .send({})
        .expect(400)
        .expect({ error: 'Missing name' });

      expect(booklistsService.create)
        .not.toHaveBeenCalled();
    });

    it('rejects adding a list item without a book ID', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists/example-list/items')
        .set('Authorization', authorization.user)
        .send({})
        .expect(400)
        .expect({ error: 'Missing required fields' });

      expect(booklistsService.addItem)
        .not.toHaveBeenCalled();
    });

    it('allows authenticated booklist creation', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists')
        .set('Authorization', authorization.user)
        .send({ name: 'My Books' })
        .expect(201)
        .expect({
          name: 'My Books',
          ownerId: 'alice',
        });

      expect(booklistsService.create)
        .toHaveBeenCalledWith(
          'alice',
          { name: 'My Books' },
        );
    });
  });

  describe('Notifications service', () => {
    it('rejects unauthenticated notification access', async () => {
      await request(notifications.getHttpServer())
        .get('/api/notifications')
        .expect(401);

      expect(notificationsService.listByUser)
        .not.toHaveBeenCalled();
    });

    it('rejects requests without a username identity', async () => {
      await request(notifications.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', authorization.noUsername)
        .expect(403)
        .expect({ error: 'Missing owner' });
    });

    it('returns 404 for an unavailable notification', async () => {
      const notificationId = '507f1f77bcf86cd799439011';

      await request(notifications.getHttpServer())
        .post(`/api/notifications/${notificationId}/read`)
        .set('Authorization', authorization.user)
        .expect(404)
        .expect({ error: 'Notification not found' });

      expect(notificationsService.markRead)
        .toHaveBeenCalledWith(notificationId, 'alice');
    });

    it('returns notifications for the authenticated user', async () => {
      await request(notifications.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', authorization.user)
        .expect(200)
        .expect({ notifications: [] });

      expect(notificationsService.listByUser)
        .toHaveBeenCalledWith('alice');
    });
  });
});
