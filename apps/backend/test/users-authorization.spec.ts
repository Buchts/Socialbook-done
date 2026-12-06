import 'reflect-metadata';

import { Global, INestApplication, Module } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request = require('supertest');

import { applyCommonAppMiddleware } from '../src/apps/app-bootstrap';
import { UsersApiModule } from '../src/apps/users/users.module';
import { KeycloakAdminService } from '../src/auth/keycloak-admin.service';
import { DatabaseModule } from '../src/database/database.module';
import { Profile } from '../src/profiles/profile.schema';
import { spaClientId, startJwtFixture } from './helpers/http-jwt';

const connectionToken = getConnectionToken();

@Global()
@Module({
  providers: [{ provide: connectionToken, useValue: {} }],
  exports: [connectionToken],
})
class TestDatabaseModule {}

const originalEnv = process.env;
const aliceSubject = 'users-alice-subject';
const bobSubject = 'users-bob-subject';
const adminSubject = 'users-admin-subject';
const updatedImage = 'https://images.example.test/new-avatar.png';
const sensitiveDiagnostic = 'internal-provider-diagnostic details should never reach the caller';

const privateProviderFields = {
  firstName: 'PrivateGivenName',
  lastName: 'PrivateFamilyName',
  email: 'private-email@example.test',
  attributes: { age: ['35'], privateField: ['synthetic private data'] },
  credentials: [{ type: 'password', value: 'synthetic placeholder' }],
  realmRoles: ['admin'],
  createdTimestamp: 1700000000000,
  futureProviderField: 'implicit exposure regression',
};

type ProviderUser = {
  id: string;
  username: string;
  enabled: boolean;
  serviceAccountClientId?: string;
} & Partial<typeof privateProviderFields>;

type ProfileRow = {
  ownerSubject?: string;
  username?: string;
  publicDisplayName?: string;
  imageUrl: string;
  audit?: string;
};

const profileModel = {
  init: jest.fn().mockResolvedValue(undefined),
  findOne: jest.fn(),
  find: jest.fn(),
  findOneAndUpdate: jest.fn(),
};

function leanQuery<T>(execute: () => T) {
  const operation = { lean: () => ({ exec: async () => execute() }) };
  return { ...operation, select: () => operation };
}

function providerResponse(status: number, body: unknown) {
  return { status, body: JSON.stringify(body), headers: {} };
}

describe('Users API profile and discovery authorization', () => {
  let app: INestApplication;
  let jwt: Awaited<ReturnType<typeof startJwtFixture>>;
  let providerRequest: jest.SpyInstance;
  let providerUsers: ProviderUser[];
  let profiles: ProfileRow[];
  let authorization: Record<
    'alice' | 'bob' | 'admin' | 'oldAliceName' | 'recycledAliceName' |
    'wrongAudience' | 'roleless' | 'malformed' | 'clientOnly',
    string
  >;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    jwt = await startJwtFixture();
    process.env = {
      ...originalEnv,
      ...jwt.env,
      KEYCLOAK_ADMIN_CLIENT_ID: 'synthetic-fixture-client',
      KEYCLOAK_ADMIN_CLIENT_SECRET: 'synthetic-fixture-placeholder',
    };
    const user = { roles: ['user'] };
    authorization = {
      alice: await jwt.authorization(aliceSubject, { preferred_username: 'alice', realm_access: user }),
      bob: await jwt.authorization(bobSubject, { preferred_username: 'bob', realm_access: user }),
      admin: await jwt.authorization(adminSubject, {
        preferred_username: 'admin',
        realm_access: { roles: ['admin'] },
      }),
      oldAliceName: await jwt.authorization(aliceSubject, { preferred_username: 'old-alice', realm_access: user }),
      recycledAliceName: await jwt.authorization(bobSubject, { preferred_username: 'alice', realm_access: user }),
      wrongAudience: await jwt.authorization(aliceSubject, { preferred_username: 'alice', realm_access: user, aud: 'wrong-audience' }),
      roleless: await jwt.authorization(aliceSubject, { preferred_username: 'alice' }),
      malformed: await jwt.authorization(aliceSubject, { realm_access: { roles: ['user', 42] } }),
      clientOnly: await jwt.authorization(aliceSubject, { resource_access: { [spaClientId]: { roles: ['admin', 'user'] } } }),
    };

    const moduleRef = await Test.createTestingModule({ imports: [UsersApiModule] })
      .overrideModule(DatabaseModule).useModule(TestDatabaseModule)
      .overrideProvider(getModelToken(Profile.name)).useValue(profileModel)
      .compile();

    app = moduleRef.createNestApplication();
    applyCommonAppMiddleware(app, {
      title: 'Socialbook Users API',
      description: 'Authentication and profile service',
      path: 'api/docs/users',
    }, 'users');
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
    providerUsers = [
      { id: aliceSubject, username: 'alice', enabled: true, ...privateProviderFields },
      { id: bobSubject, username: 'bob', enabled: true, ...privateProviderFields },
      { id: adminSubject, username: 'admin', enabled: true },
      { id: 'disabled-subject', username: 'alice-disabled', enabled: false },
      { id: 'workload-subject', username: 'alice-worker', enabled: true, serviceAccountClientId: 'fixture-client' },
      { id: 'legacy-no-image-subject', username: 'legacy', enabled: true, ...privateProviderFields },
    ];
    profiles = [
      {
        ownerSubject: aliceSubject,
        publicDisplayName: 'Alice Reads',
        imageUrl: 'https://images.example.test/alice.png',
        audit: 'internal fixture tag',
      },
      { ownerSubject: bobSubject, imageUrl: 'https://images.example.test/bob.png' },
      { username: 'legacy', imageUrl: 'https://images.example.test/legacy.png' },
    ];

    const provider = app.get(KeycloakAdminService) as unknown as {
      request(method: string, url: URL): Promise<ReturnType<typeof providerResponse>>;
    };
    providerRequest = jest.spyOn(provider, 'request').mockImplementation(async (method, url) => {
      if (method === 'POST' && url.pathname.endsWith('/protocol/openid-connect/token')) {
        return providerResponse(200, { access_token: 'fixture-access-token' });
      }

      if (method === 'GET' && url.pathname.endsWith('/users')) {
        // The unfiltered Keycloak directory projection excludes service accounts.
        // Include a linked service account to check defensive exclusion too.
        return providerResponse(200, providerUsers);
      }

      throw new Error('Unexpected request in the provider fixture');
    });

    profileModel.findOne.mockImplementation((filter: { ownerSubject: string }) => leanQuery(
      () => profiles.find(row => row.ownerSubject === filter.ownerSubject) ?? null,
    ));
    profileModel.find.mockImplementation((filter: { ownerSubject: { $in: string[] } }) => leanQuery(
      () => profiles.filter(row => row.ownerSubject && filter.ownerSubject.$in.includes(row.ownerSubject)),
    ));
    profileModel.findOneAndUpdate.mockImplementation((
      filter: { ownerSubject: string },
      change: { $set: { imageUrl: string } },
    ) => leanQuery(() => {
      const row = profiles.find(entry => entry.ownerSubject === filter.ownerSubject);
      if (row) return Object.assign(row, change.$set);
      const created = { ownerSubject: filter.ownerSubject, ...change.$set };
      profiles.push(created);
      return created;
    }));
  });

  describe('public profile projection', () => {
    it.each(['anonymous', 'alice', 'bob', 'admin', 'malformedBearer'] as const)(
      'returns the same explicit projection for %s',
      async caller => {
        const call = api().get('/api/profile/alice');
        if (caller === 'malformedBearer') {
          call.set('Authorization', 'Bearer invalid.jwt.value');
        } else if (caller !== 'anonymous') {
          call.set('Authorization', authorization[caller]);
        }

        await call.expect(200).expect({
          username: 'alice',
          displayName: 'Alice Reads',
          imageUrl: 'https://images.example.test/alice.png',
        });
      },
    );

    it('omits absent optional fields, legal names and a legacy username-owned image', async () => {
      await api().get('/api/profile/legacy').expect(200).expect({ username: 'legacy' });
      expect(profileModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ ownerSubject: 'legacy-no-image-subject' }),
      );
    });

    it.each(['unknown', 'alice-disabled', 'alice-worker'])('uses one not-found response for %s', async handle => {
      const { body: unknown } = await api().get('/api/profile/missing').expect(404);
      const { body } = await api().get(`/api/profile/${handle}`).expect(404);
      expect(body).toEqual(unknown);
    });

    it('does not use a partial or unrelated provider match for exact profiles', async () => {
      await api().get('/api/profile/ali').expect(404);
      expect(profileModel.findOne).not.toHaveBeenCalled();
    });

    it('does not use an ambiguous canonical username match', async () => {
      providerUsers.push({ id: 'duplicate-alice', username: 'alice', enabled: true });

      await api().get('/api/profile/alice').expect(502);
      expect(profileModel.findOne).not.toHaveBeenCalled();
    });

    it.each(['a'.repeat(65), '..', 'alice@example.test', 'bad handle'])('rejects invalid handles before provider access', async handle => {
      await api().get(`/api/profile/${encodeURIComponent(handle)}`).expect(400);
      expect(providerRequest).not.toHaveBeenCalled();
    });
  });

  describe('authentication on protected Users operations', () => {
    it.each([
      ['anonymous', 401],
      ['wrongAudience', 401],
      ['roleless', 403],
      ['malformed', 403],
      ['clientOnly', 403],
    ] as const)('rejects %s without provider or profile operations', async (caller, status) => {
      const search = api().get('/api/users?search=alice');
      const image = api().post('/api/profile/image').send({ imageUrl: updatedImage });
      if (caller !== 'anonymous') {
        search.set('Authorization', authorization[caller]);
        image.set('Authorization', authorization[caller]);
      }

      await search.expect(status);
      await image.expect(status);
      expect(providerRequest).not.toHaveBeenCalled();
      expect(profileModel.find).not.toHaveBeenCalled();
      expect(profileModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('reader discovery', () => {
    it.each(['alice', 'admin'] as const)('returns only eligible minimal projections to %s', async caller => {
      await api().get('/api/users?search=ali').set('Authorization', authorization[caller])
        .expect(200).expect({
          users: [{
            username: 'alice',
            displayName: 'Alice Reads',
            imageUrl: 'https://images.example.test/alice.png',
          }],
        });

      const searchCalls = providerRequest.mock.calls.filter(([method]) => method === 'GET');
      expect(searchCalls).toHaveLength(1);
      const url = searchCalls[0][1] as URL;
      expect(url.searchParams.has('search')).toBe(false);
      expect(url.searchParams.has('username')).toBe(false);
      expect(url.searchParams.get('max')).toBe('501');
    });

    it.each(['/api/users', '/api/users?search=', '/api/users?search=%20%20'])('does not enumerate accounts for %s', async path => {
      await api().get(path).set('Authorization', authorization.alice)
        .expect(200).expect({ users: [] });
      expect(providerRequest).not.toHaveBeenCalled();
    });

    it.each(['missing', 'PrivateGivenName', 'PrivateFamilyName', 'private-email'])(
      'returns no unrelated reader for a query matching only private fields or no accounts',
      async search => {
        await api().get('/api/users').query({ search }).set('Authorization', authorization.alice)
          .expect(200).expect({ users: [] });
      },
    );

    it.each([
      '/api/users?search=alice&search=bob',
      '/api/users?search%5B%24ne%5D=alice',
      '/api/users?search=alice&max=900',
      '/api/users?search=alice%40example.test',
      '/api/users?search=..',
      `/api/users?search=${'a'.repeat(65)}`,
    ])('rejects invalid or ambiguous query %s before provider lookup', async path => {
      await api().get(path).set('Authorization', authorization.alice).expect(400);
      expect(providerRequest).not.toHaveBeenCalled();
      expect(profileModel.find).not.toHaveBeenCalled();
    });

    it('filters before limiting the bounded reader projection', async () => {
      providerUsers = [
        ...providerUsers,
        ...Array.from({ length: 25 }, (_, index) => ({
          id: `reader-subject-${index}`,
          username: `reader-${index}`,
          enabled: true,
        })),
      ];
      const { body } = await api().get('/api/users').query({ search: ' reader- ' })
        .set('Authorization', authorization.alice).expect(200);

      expect(body.users).toHaveLength(20);
      for (const result of body.users) {
        expect(result).toEqual({ username: expect.stringMatching(/^reader-\d+$/) });
      }
    });
  });

  describe.each([
    ['public profile', '/api/profile/alice'],
    ['reader discovery', '/api/users?search=alice'],
  ] as const)('sanitized upstream errors for %s', (_name, path) => {
    it.each([
      [403, 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE'],
      [503, 503, 'IDENTITY_PROVIDER_UNAVAILABLE'],
    ] as const)('maps provider status %i to HTTP %i with stable error code', async (upstream, status, code) => {
      providerRequest
        .mockResolvedValueOnce(providerResponse(200, { access_token: 'fixture-access-token' }))
        .mockResolvedValueOnce(providerResponse(upstream, { error: sensitiveDiagnostic }));

      const { body } = await api().get(path).set('Authorization', authorization.alice).expect(status);
      expect(body).toHaveProperty('code', code);
      expect(JSON.stringify(body)).not.toContain(sensitiveDiagnostic);
      expect(body).not.toHaveProperty('users');
    });

    it.each([
      providerResponse(200, { unexpectedProviderField: sensitiveDiagnostic }),
      { status: 200, body: sensitiveDiagnostic, headers: {} },
    ])('sanitizes an invalid successful provider response', async response => {
      providerRequest
        .mockResolvedValueOnce(providerResponse(200, { access_token: 'fixture-access-token' }))
        .mockResolvedValueOnce(response);

      const { body } = await api().get(path).set('Authorization', authorization.alice).expect(502);
      expect(body).toHaveProperty('code', 'IDENTITY_PROVIDER_INVALID_RESPONSE');
      expect(JSON.stringify(body)).not.toContain(sensitiveDiagnostic);
      expect(body).not.toHaveProperty('users');
    });

    it('sanitizes failed admin token acquisition', async () => {
      providerRequest.mockResolvedValueOnce(providerResponse(403, { error: sensitiveDiagnostic }));

      const { body } = await api().get(path).set('Authorization', authorization.alice).expect(502);
      expect(body).toHaveProperty('code', 'IDENTITY_PROVIDER_INVALID_RESPONSE');
      expect(JSON.stringify(body)).not.toContain(sensitiveDiagnostic);
      expect(providerRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe('self-only profile image updates', () => {
    it('updates only the authenticated subject and preserves unrelated profile and provider data', async () => {
      const originalProviderUsers = structuredClone(providerUsers);
      const before = { ...profiles[0] };
      const bob = { ...profiles[1] };

      await api().post('/api/profile/image').set('Authorization', authorization.oldAliceName)
        .send({ imageUrl: updatedImage }).expect(200).expect({
          username: 'alice', displayName: 'Alice Reads', imageUrl: updatedImage,
        });
      expect(profileModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ ownerSubject: aliceSubject }),
        { $set: { imageUrl: updatedImage } },
        expect.objectContaining({ upsert: true }),
      );
      expect(profiles).toContainEqual({ ...before, imageUrl: updatedImage });
      expect(profiles).toContainEqual(bob);
      expect(providerUsers).toEqual(originalProviderUsers);
      expect(providerRequest.mock.calls.filter(([method]) => method !== 'GET').map(([, url]) => url.pathname))
        .toEqual([expect.stringMatching(/\/protocol\/openid-connect\/token$/)]);
    });

    it('does not transfer ownership when another subject presents the recycled handle', async () => {
      const alice = { ...profiles[0] };
      await api().post('/api/profile/image').set('Authorization', authorization.recycledAliceName)
        .send({ imageUrl: updatedImage }).expect(200).expect({ username: 'bob', imageUrl: updatedImage });

      expect(profiles).toContainEqual(alice);
      expect(profiles).toContainEqual({ ownerSubject: bobSubject, imageUrl: updatedImage });
    });

    it('allows a realm administrator to upsert only their own subject profile', async () => {
      const alice = { ...profiles[0] };
      await api().post('/api/profile/image').set('Authorization', authorization.admin)
        .send({ imageUrl: updatedImage }).expect(200).expect({ username: 'admin', imageUrl: updatedImage });

      expect(profiles).toContainEqual(alice);
      expect(profiles.filter(profile => profile.ownerSubject === adminSubject))
        .toEqual([{ ownerSubject: adminSubject, imageUrl: updatedImage }]);
    });

    it('keeps repeated writes to one profile for the authenticated subject', async () => {
      const sendImage = (imageUrl: string) => api().post('/api/profile/image')
        .set('Authorization', authorization.admin).send({ imageUrl }).expect(200);
      await sendImage(updatedImage);
      const nextImage = 'https://images.example.test/next.png';
      await sendImage(nextImage);

      expect(profiles.filter(profile => profile.ownerSubject === adminSubject))
        .toEqual([{ ownerSubject: adminSubject, imageUrl: nextImage }]);
      expect(profileModel.findOneAndUpdate.mock.calls.map(([filter]) => filter))
        .toEqual([{ ownerSubject: adminSubject }, { ownerSubject: adminSubject }]);
    });

    it.each([
      ['alice', { username: 'bob' }],
      ['alice', { userId: bobSubject }],
      ['alice', { email: 'private-email@example.test' }],
      ['admin', { ownerSubject: aliceSubject }],
      ['admin', { profile: { username: 'alice' } }],
    ] as const)('rejects undeclared identity selectors from %s before a write', async (caller, fields) => {
      await api().post('/api/profile/image').set('Authorization', authorization[caller])
        .send({ imageUrl: updatedImage, ...fields }).expect(400);
      expect(profileModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(providerRequest).not.toHaveBeenCalled();
    });

    it.each([
      '', 'javascript:example', 'data:image/png;base64,AAAA',
      'https://user@images.example.test/avatar.png', 'https://images.example.test/avatar.png?token=synthetic',
      'https://images.example.test/avatar.png#fragment', `https://images.example.test/${'x'.repeat(2048)}`,
      { path: '/avatar.png' }, ['https://images.example.test/avatar.png'],
    ])('rejects invalid image input before accessing provider or persistence', async imageUrl => {
      await api().post('/api/profile/image').set('Authorization', authorization.alice)
        .send({ imageUrl }).expect(400);
      expect(profileModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(providerRequest).not.toHaveBeenCalled();
    });
  });

  it('documents only the approved public fields and image input in live Users OpenAPI', async () => {
    const { body } = await api().get('/api/docs/users-json').expect(200).expect('Content-Type', /json/);
    const profile = body.paths['/api/profile/{username}'].get;
    const search = body.paths['/api/users'].get;
    const image = body.paths['/api/profile/image'].post;
    const profileRef = { $ref: '#/components/schemas/PublicProfileResponse' };

    expect(Object.keys(body.components.schemas.PublicProfileResponse.properties).sort())
      .toEqual(['displayName', 'imageUrl', 'username']);
    expect(body.components.schemas.PublicProfileResponse.required).toEqual(['username']);
    expect(body.components.schemas.ReaderSearchResponse.properties).toEqual({
      users: { type: 'array', items: profileRef },
    });
    expect(profile.responses['200'].content['application/json'].schema).toEqual(profileRef);
    expect(image.responses['200'].content['application/json'].schema).toEqual(profileRef);
    expect(image.requestBody.content['application/json'].schema).toMatchObject({
      additionalProperties: false,
      required: ['imageUrl'],
    });
    expect(Object.keys(image.requestBody.content['application/json'].schema.properties)).toEqual(['imageUrl']);
    expect(image.responses).not.toHaveProperty('201');
    expect(profile.security ?? []).toEqual([]);
    expect(search.security).toContainEqual({ bearer: [] });
    expect(image.security).toContainEqual({ bearer: [] });
    expect(Object.keys(profile.responses)).toEqual(expect.arrayContaining(['200', '400', '404', '502', '503']));
    expect(Object.keys(search.responses)).toEqual(expect.arrayContaining(['200', '400', '401', '403', '502', '503']));
    expect(Object.keys(image.responses)).toEqual(expect.arrayContaining(['200', '400', '401', '403', '404', '502', '503']));
  });
});
