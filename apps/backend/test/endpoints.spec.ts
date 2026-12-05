import 'reflect-metadata';

import {
  INestApplication,
  Provider,
  Type,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import request = require('supertest');

import { jwtVerify, createRemoteJWKSet } from 'jose';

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

import { KeycloakAuthService }
  from '../src/auth/keycloak-auth.service';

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

jest.mock('jose', () => ({
  ...jest.requireActual('jose'),
  jwtVerify: jest.fn(),
  createRemoteJWKSet: jest.fn(),
}));

const originalEnv = process.env;

const USER_TOKEN = 'Bearer test-user-token';

const applications: INestApplication[] = [];

const adminService = {
  createUser: jest.fn(),
  searchUsers: jest.fn().mockResolvedValue([
    { username: 'bob' },
  ]),
  deleteUserByUsername: jest.fn(),
};

const appService = {
  getFeed: jest.fn().mockResolvedValue([]),
  addBookReview: jest.fn(),
  addReviewComment: jest.fn().mockResolvedValue(null),
};

const friendsService = {
  addFriend: jest.fn(),
  listFriends: jest.fn().mockResolvedValue([]),
};

const booklistsService = {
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
  let users: INestApplication;
  let reviews: INestApplication;
  let social: INestApplication;
  let booklists: INestApplication;
  let notifications: INestApplication;

  beforeAll(async () => {
    process.env = { ...originalEnv };

    process.env.KEYCLOAK_URL = 'http://localhost:8081';
    process.env.KEYCLOAK_REALM = 'Userenter';
    process.env.KEYCLOAK_PUBLIC_CLIENT_ID = 'socialbook';
    process.env.KEYCLOAK_AUDIENCE = 'socialbook-api';

    users = await createApp(
      UsersController,
      [
        {
          provide: KeycloakAdminService,
          useValue: adminService,
        },
        {
          provide: KeycloakAuthService,
          useValue: {},
        },
        {
          provide: ProfilesService,
          useValue: {},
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
        {
          provide: QueueService,
          useValue: {},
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

  beforeEach(() => {
    (createRemoteJWKSet as unknown as jest.Mock)
      .mockReturnValue(jest.fn());

    (jwtVerify as unknown as jest.Mock)
      .mockImplementation(async (token: string) => {
        if (token === 'test-user-token') {
          return {
            payload: {
              sub: 'alice-id',
              typ: 'Bearer',
              azp: 'socialbook',
              iat: 1700000000,
              exp: 1700003600,
              preferred_username: 'alice',
              realm_access: {
                roles: ['user'],
              },
            },
          };
        }

        if (token === 'test-no-username-token') {
          return {
            payload: {
              sub: 'unknown-id',
              typ: 'Bearer',
              azp: 'socialbook',
              iat: 1700000000,
              exp: 1700003600,
              realm_access: {
                roles: ['user'],
              },
            },
          };
        }

        throw new Error('Invalid token');
      });
  });

  afterAll(async () => {
    try {
      await Promise.all(
        applications.map(app => app.close()),
      );
    } finally {
      process.env = originalEnv;
    }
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
        .set('Authorization', USER_TOKEN)
        .expect(403);

      expect(adminService.deleteUserByUsername)
        .not.toHaveBeenCalled();
    });

    it('rejects signup with invalid data', async () => {
      await request(users.getHttpServer())
        .post('/api/signup')
        .send({
          username: 'alice',
          email: 'invalid-email',
        })
        .expect(400);

      expect(adminService.createUser)
        .not.toHaveBeenCalled();
    });

    it('allows authenticated user search', async () => {
      await request(users.getHttpServer())
        .get('/api/users?search=bob')
        .set('Authorization', USER_TOKEN)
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
        .set('Authorization', USER_TOKEN)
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
        .set('Authorization', USER_TOKEN)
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
        .set('Authorization', USER_TOKEN)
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
        .set('Authorization', USER_TOKEN)
        .send({ friendId: 'alice' })
        .expect(400)
        .expect({ error: 'Cannot add yourself' });

      expect(friendsService.addFriend)
        .not.toHaveBeenCalled();
    });

    it('rejects a missing friend ID', async () => {
      await request(social.getHttpServer())
        .post('/api/friends')
        .set('Authorization', USER_TOKEN)
        .send({})
        .expect(400);

      expect(friendsService.addFriend)
        .not.toHaveBeenCalled();
    });

    it('returns the authenticated friends list', async () => {
      await request(social.getHttpServer())
        .get('/api/friends')
        .set('Authorization', USER_TOKEN)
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
        .set('Authorization', USER_TOKEN)
        .send({})
        .expect(400)
        .expect({ error: 'Missing name' });

      expect(booklistsService.create)
        .not.toHaveBeenCalled();
    });

    it('rejects adding a list item without a book ID', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists/example-list/items')
        .set('Authorization', USER_TOKEN)
        .send({})
        .expect(400)
        .expect({ error: 'Missing required fields' });

      expect(booklistsService.addItem)
        .not.toHaveBeenCalled();
    });

    it('allows authenticated booklist creation', async () => {
      await request(booklists.getHttpServer())
        .post('/api/booklists')
        .set('Authorization', USER_TOKEN)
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
        .set(
          'Authorization',
          'Bearer test-no-username-token',
        )
        .expect(403)
        .expect({ error: 'Missing owner' });
    });

    it('returns 404 for an unavailable notification', async () => {
      const notificationId = '507f1f77bcf86cd799439011';

      await request(notifications.getHttpServer())
        .post(`/api/notifications/${notificationId}/read`)
        .set('Authorization', USER_TOKEN)
        .expect(404)
        .expect({ error: 'Notification not found' });

      expect(notificationsService.markRead)
        .toHaveBeenCalledWith(notificationId, 'alice');
    });

    it('returns notifications for the authenticated user', async () => {
      await request(notifications.getHttpServer())
        .get('/api/notifications')
        .set('Authorization', USER_TOKEN)
        .expect(200)
        .expect({ notifications: [] });

      expect(notificationsService.listByUser)
        .toHaveBeenCalledWith('alice');
    });
  });
});
