import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AppService } from '../app.service';
import { applyCommonAppMiddleware } from '../apps/app-bootstrap';
import { ReviewsController } from '../apps/reviews/reviews.controller';
import { UsersController } from '../apps/users/users.controller';
import { SocialController } from '../apps/social/social.controller';
import { NotificationsController } from '../apps/notifications/notifications.controller';
import { BooklistsClientService } from '../apps/social/booklists-client.service';
import { KeycloakAdminService } from '../auth/keycloak-admin.service';
import { KeycloakAuthService } from '../auth/keycloak-auth.service';
import { KeycloakRequestError } from '../auth/keycloak-http';
import { BooklistsController } from '../booklists/booklists.controller';
import { BooklistsService } from '../booklists/booklists.service';
import { FriendsService } from '../friends/friends.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProfilesService } from '../profiles/profiles.service';
import { QueueService } from '../queue/queue.service';

describe('HTTP failures across the five APIs', () => {
  let app: INestApplication;
  let identity: Server;
  let base: string;
  let token: string;
  let idToken: string;
  const savedEnv = { ...process.env };
  const providers = [
    { provide: AppService, useValue: {
      hasRequiredReviewFields: jest.fn().mockReturnValue(true),
      health: jest.fn().mockReturnValue({ status: 'ok' }),
      addReviewComment: jest.fn().mockResolvedValue(null),
      addReplyToComment: jest.fn().mockResolvedValue(null),
    } },
    { provide: QueueService, useValue: { enqueueImport: jest.fn().mockResolvedValue(false) } },
    { provide: KeycloakAdminService, useValue: {
      findUserByUsername: jest.fn().mockResolvedValue(null),
      createUser: jest.fn().mockRejectedValue(new KeycloakRequestError('Failed to create user', 409, 'User exists with same username')),
    } },
    { provide: KeycloakAuthService, useValue: { passwordLoginEnabled: true } },
    { provide: ProfilesService, useValue: {} },
    { provide: FriendsService, useValue: {} },
    { provide: BooklistsClientService, useValue: { listPublicByOwner: jest.fn().mockRejectedValue(new Error('Unavailable')) } },
    { provide: BooklistsService, useValue: {
      deleteList: jest.fn().mockResolvedValue(false),
      listItems: jest.fn().mockResolvedValue(null),
      findPublicByOwner: jest.fn().mockResolvedValue([{ name: 'Public list' }]),
      findByOwner: jest.fn().mockResolvedValue([{ name: 'Private list' }]),
    } },
    { provide: NotificationsService, useValue: { markRead: jest.fn().mockResolvedValue(null) } },
  ];

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const key = { ...await exportJWK(publicKey), kid: 'sample', alg: 'RS256', use: 'sig' };
    identity = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys: [key] }));
    });
    await new Promise<void>((resolve) => identity.listen(0, '127.0.0.1', resolve));
    const issuerRoot = 'http://127.0.0.1:' + (identity.address() as AddressInfo).port;
    process.env.KEYCLOAK_URL = issuerRoot;
    process.env.KEYCLOAK_REALM = 'socialbook';
    process.env.KEYCLOAK_AUDIENCE = 'socialbook';
    process.env.INTERNAL_API_KEY = 'test-internal-key';
    idToken = await new SignJWT({ typ: 'ID', preferred_username: 'reader' })
      .setProtectedHeader({ alg: 'RS256', kid: 'sample' })
      .setIssuer(issuerRoot + '/realms/socialbook')
      .setAudience('socialbook')
      .setSubject('test-reader-001')
      .setExpirationTime('5m')
      .sign(privateKey);
    token = await new SignJWT({ typ: 'Bearer', preferred_username: 'reader', realm_access: { roles: ['reader'] } })
      .setProtectedHeader({ alg: 'RS256', kid: 'sample' })
      .setIssuer(issuerRoot + '/realms/socialbook')
      .setAudience('socialbook')
      .setSubject('test-reader-001')
      .setExpirationTime('5m')
      .sign(privateKey);

    const moduleRef = await Test.createTestingModule({
      controllers: [ReviewsController, UsersController, SocialController, NotificationsController, BooklistsController],
      providers,
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    applyCommonAppMiddleware(app, { title: 'Test API', description: 'HTTP tests', path: 'docs' }, 'test');
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    if (identity) {
      identity.closeAllConnections();
      await new Promise<void>((resolve) => identity.close(() => resolve()));
    }
    process.env = savedEnv;
  });

  const cases: [string, string, string, number, boolean, unknown?][] = [
    ['Reviews requires authentication', 'GET', '/feed', 401, false],
    ['Reviews rejects oversized feed pages', 'GET', '/feed?limit=101', 400, true],
    ['Reviews rejects an out-of-range rating', 'POST', '/reviews', 400, true, {
      book: 'Dune', rating: 10, genre: 'Sci-Fi', review: 'A review',
    }],
    ['Books rejects an unknown sort', 'GET', '/books?sort=random', 400, false],
    ['Books rejects an oversized page', 'GET', '/books?limit=500', 400, false],
    ['Reviews returns 404 for a missing review', 'POST', '/reviews/missing/comments', 404, true, { message: 'Hello' }],
    ['Reviews returns 404 for a missing parent', 'POST', '/comments/missing/replies', 404, true, {
      message: 'Hello', reviewId: 'missing',
    }],
    ['Reviews reports an unavailable import broker', 'POST', '/imports', 503, true, { query: 'Dune' }],
    ['Users rejects a missing password', 'POST', '/login', 400, false, { username: 'reader' }],
    ['Users requires an admin role', 'DELETE', '/admin/users/reader', 403, true],
    ['Users does not return a missing profile', 'GET', '/profile/missing', 404, true],
    ['Social requires authentication', 'GET', '/friends', 401, false],
    ['Social rejects adding yourself', 'POST', '/friends', 400, true, { friendId: 'reader' }],
    ['Social reports an unavailable Booklists API', 'GET', '/friends/another-reader/booklists', 503, true],
    ['Social keeps follower lookup internal', 'GET', '/internal/followers/reader', 403, false],
    ['Notifications requires authentication', 'GET', '/notifications', 401, false],
    ['Notifications returns 404 for an inaccessible notification', 'POST', '/notifications/missing/read', 404, true],
    ['Notifications rejects an unauthenticated producer', 'POST', '/internal/notifications', 403, false, {}],
    ['Booklists requires authentication for mutations', 'POST', '/booklists', 401, false, { name: 'Books' }],
    ['Booklists rejects an empty name', 'POST', '/booklists', 400, true, {}],
    ['Booklists returns 404 for a list owned by someone else', 'DELETE', '/booklists/missing', 404, true],
    ['Booklists hides private items', 'GET', '/booklists/private-list/items', 404, false],
    ['Booklists keeps the public-list lookup internal', 'GET', '/internal/booklists/public/reader', 403, false],
    ['Users maps a Keycloak conflict without leaking its body', 'POST', '/signup', 409, false, {
      username: 'reader', password: 'secret-pass', firstName: 'R', lastName: 'D', email: 'r@example.com',
    }],
  ];

  const scenarios = cases.map(([title, method, path, status, authenticated, body]) =>
    ({ title, method, path, status, authenticated, body }));

  it.each(scenarios)('$title', async ({ method, path, status, authenticated, body }) => {
    const headers: Record<string, string> = {};
    if (authenticated) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(base + '/api' + path, { method, headers, body: JSON.stringify(body) });
    expect(response.status).toBe(status);
    await response.arrayBuffer();
  });

  it('rejects an ID token used as a bearer token', async () => {
    const response = await fetch(base + '/api/friends', { headers: { authorization: 'Bearer ' + idToken } });
    expect(response.status).toBe(401);
    await response.arrayBuffer();
  });

  it('accepts the internal key on the public-list lookup', async () => {
    const response = await fetch(base + '/api/internal/booklists/public/reader', {
      headers: { authorization: 'Bearer test-internal-key' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ booklists: [{ name: 'Public list' }] });
  });

  it('returns a generic signup conflict message', async () => {
    const response = await fetch(base + '/api/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'reader', password: 'secret-pass', firstName: 'R', lastName: 'D', email: 'r@example.com' }),
    });
    expect(await response.json()).toEqual({ error: 'Username or email is already in use' });
  });

  it('only serves private lists to the authenticated owner', async () => {
    const url = base + '/api/booklists/reader';
    const anonymous = await fetch(url);
    expect(await anonymous.json()).toEqual({ booklists: [{ name: 'Public list' }] });
    const owner = await fetch(url, { headers: { authorization: 'Bearer ' + token } });
    expect(await owner.json()).toEqual({ booklists: [{ name: 'Private list' }] });
  });

  it.each(['reviews', 'users', 'social', 'notifications', 'booklists'])('reports %s healthy', async (service) => {
    const response = await fetch(base + '/api/' + service + '/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ok', service });
  });

  it('exposes route metrics with bounded labels', async () => {
    await (await fetch(base + '/api/unknown-route')).arrayBuffer();
    const response = await fetch(base + '/metrics');
    const metrics = await response.text();
    expect(metrics).toContain('route="unmatched"');
    expect(metrics).not.toContain('unknown-route');
  });
});
