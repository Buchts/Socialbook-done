import { EventEmitter } from 'node:events';
import * as http from 'node:http';
import { KeycloakAdminService, MAX_PUBLIC_READER_RESULTS } from '../src/auth/keycloak-admin.service';

describe('Keycloak administrative authentication', () => {
  const originalEnv = process.env;

  let service: KeycloakAdminService;
  let request: jest.SpyInstance;

  const response = (status: number, body: object) => ({
    status,
    body: JSON.stringify(body),
    headers: {},
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: 'http://127.0.0.1:8081',
      KEYCLOAK_REALM: 'Userenter',
      KEYCLOAK_ADMIN_CLIENT_ID: 'socialbook-admin',
      KEYCLOAK_ADMIN_CLIENT_SECRET: 'synthetic-secret',
    };

    delete process.env.KEYCLOAK_ADMIN_USERNAME;
    delete process.env.KEYCLOAK_ADMIN_PASSWORD;

    service = new KeycloakAdminService();
    request = jest.spyOn(service as any, 'request');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('authenticates using client credentials', async () => {
    request
      .mockResolvedValueOnce(response(200, {
        access_token: 'synthetic-token',
      }))
      .mockResolvedValueOnce(response(200, [
        { id: 'alice-id', username: 'alice' },
      ]));

    await expect(service.findUserByUsername('alice'))
      .resolves.toMatchObject({ id: 'alice-id', username: 'alice' });

    const [method, url, headers, body] =
      request.mock.calls[0];

    expect(method).toBe('POST');
    expect(url.pathname).toBe(
      '/realms/Userenter/protocol/openid-connect/token',
    );

    const params = new URLSearchParams(body);

    expect(params.get('grant_type'))
      .toBe('client_credentials');
    expect(params.get('client_id'))
      .toBe('socialbook-admin');
    expect(params.get('client_secret'))
      .toBe('synthetic-secret');

    expect(params.has('username')).toBe(false);
    expect(params.has('password')).toBe(false);

    expect(request.mock.calls[1][2])
      .toHaveProperty(
        'Authorization', 'Bearer synthetic-token',
      );
    expect(request.mock.calls[1][1].searchParams.get('username')).toBe('alice');
    expect(request.mock.calls[1][1].searchParams.get('exact')).toBe('true');
  });

  it.each([
    'KEYCLOAK_URL',
    'KEYCLOAK_REALM',
    'KEYCLOAK_ADMIN_CLIENT_ID',
    'KEYCLOAK_ADMIN_CLIENT_SECRET',
  ])('rejects missing configuration: %s', async key => {
    delete process.env[key];

    await expect(service.findUserByUsername('alice'))
      .rejects.toThrow(
        'Keycloak administrative client credentials are not configured',
      );

    expect(request).not.toHaveBeenCalled();
  });

  it('rejects placeholder secrets', async () => {
    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET = 'CHANGE_ME';

    await expect(service.findUserByUsername('alice'))
      .rejects.toThrow(
        'Keycloak administrative client credentials are not configured',
      );

    expect(request).not.toHaveBeenCalled();
  });

  it('never falls back to administrator passwords', async () => {
    process.env.KEYCLOAK_ADMIN_USERNAME = 'synthetic-admin';
    process.env.KEYCLOAK_ADMIN_PASSWORD = 'synthetic-password';

    request.mockResolvedValueOnce(response(401, {
      error: 'invalid_client',
    }));

    await expect(service.findUserByUsername('alice'))
      .rejects.toThrow(
        'Keycloak client credentials request failed (401)',
      );

    expect(request).toHaveBeenCalledTimes(1);

    const params = new URLSearchParams(
      request.mock.calls[0][3],
    );

    expect(params.get('grant_type'))
      .toBe('client_credentials');
    expect(params.has('password')).toBe(false);
  });

  it('rejects a response without an access token', async () => {
    request.mockResolvedValueOnce(response(200, {}));

    await expect(service.findUserByUsername('alice'))
      .rejects.toThrow(
        'Keycloak token response missing access_token',
      );

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects forbidden administrative API requests', async () => {
    request
      .mockResolvedValueOnce(response(200, {
        access_token: 'synthetic-token',
      }))
      .mockResolvedValueOnce(response(403, {
        error: 'Forbidden',
      }));

    await expect(service.findUserByUsername('alice'))
      .rejects.toMatchObject({ status: 403 });
  });

  describe('public reader directory', () => {
    const alice = {
      id: 'alice-subject',
      username: 'alice.reader',
      enabled: true,
      email: 'private-email@example.invalid',
      firstName: 'PrivateGivenName',
      lastName: 'PrivateFamilyName',
      attributes: { displayName: ['Unapproved provider attribute'] },
      realmRoles: ['admin'],
    };

    const readersResponse = (rows: object) => {
      request.mockResolvedValueOnce(response(200, { access_token: 'synthetic-token' }));
      request.mockResolvedValueOnce(response(200, rows));
    };

    const expectProviderError = (promise: Promise<unknown>, status: number, code: string) =>
      expect(promise).rejects.toMatchObject({
        status,
        response: { statusCode: status, code, message: expect.stringMatching(/^The identity provider/) },
      });

    it('uses the service-account-excluding directory branch and matches only handles locally', async () => {
      readersResponse([alice]);
      await expect(service.searchPublicReaders(' READER ')).resolves.toEqual([
        { subject: 'alice-subject', username: 'alice.reader' },
      ]);

      const [method, endpoint, headers, , signal] = request.mock.calls[1];
      expect(method).toBe('GET');
      expect(endpoint.pathname).toBe('/admin/realms/Userenter/users');
      expect(Object.fromEntries(endpoint.searchParams)).toEqual({
        first: '0',
        max: '501',
        briefRepresentation: 'true',
      });
      expect(headers).toEqual({ Authorization: 'Bearer synthetic-token' });
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(request.mock.calls[0][4]).toBe(signal);
    });

    it.each(['PrivateGivenName', 'PrivateFamilyName', 'private-email', 'private-email@example.invalid'])(
      'does not match private identity fields: %s',
      async query => {
        readersResponse([alice]);
        await expect(service.searchPublicReaders(query)).resolves.toEqual([]);
      },
    );

    it('conceals disabled, service, federated and unsupported-handle accounts', async () => {
      readersResponse([
        alice,
        { ...alice, id: 'disabled', username: 'disabled.reader', enabled: false },
        { ...alice, id: 'machine', username: 'ordinary-looking.reader', serviceAccountClientId: 'workload' },
        { ...alice, id: 'external', username: 'linked.reader', federationLink: 'remote' },
        { ...alice, id: 'f:directory:reader', username: 'federated.reader' },
        { ...alice, id: 'email-as-username', username: 'email.reader@example.invalid' },
      ]);

      await expect(service.searchPublicReaders('reader'))
        .resolves.toEqual([{ subject: 'alice-subject', username: 'alice.reader' }]);
    });

    it('uses exact handle resolution and the provider’s canonical username', async () => {
      readersResponse([alice]);
      await expect(service.lookupPublicReader('ALICE.READER'))
        .resolves.toEqual({ subject: 'alice-subject', username: 'alice.reader' });

      readersResponse([alice]);
      await expect(service.lookupPublicReader('alice')).resolves.toBeNull();
    });

    it('resolves an immutable subject independently of a username rename', async () => {
      readersResponse([{ ...alice, username: 'renamed.reader' }]);
      await expect(service.lookupPublicReaderBySubject('alice-subject'))
        .resolves.toEqual({ subject: 'alice-subject', username: 'renamed.reader' });

      readersResponse([alice]);
      await expect(service.lookupPublicReaderBySubject('reserved-subject')).resolves.toBeNull();
    });

    it('bounds result count and avoids any upstream calls on an empty query', async () => {
      await expect(service.searchPublicReaders(' ')).resolves.toEqual([]);
      expect(request).not.toHaveBeenCalled();

      readersResponse(Array.from({ length: MAX_PUBLIC_READER_RESULTS + 1 }, (_, index) => ({
        id: `reader-${index}`, username: `reader${index}`, enabled: true,
      })));
      await expect(service.searchPublicReaders('reader')).resolves.toHaveLength(MAX_PUBLIC_READER_RESULTS);
    });

    it('reports an oversized directory as unavailable rather than an incomplete miss', async () => {
      readersResponse(Array(501).fill(alice));
      await expectProviderError(service.searchPublicReaders('absent'), 503, 'IDENTITY_PROVIDER_UNAVAILABLE');
    });

    it.each([
      ['object instead of array', { users: [alice] }],
      ['non-object user', [null]],
      ['missing enabled marker', [{ id: alice.id, username: alice.username }]],
      ['duplicate identity', [alice, { ...alice, username: 'other.reader' }]],
      ['ambiguous canonical username', [alice, { ...alice, id: 'different-id', username: 'ALICE.READER' }]],
    ])('sanitizes malformed directory data: %s', async (_label, payload) => {
      readersResponse(payload as object);
      await expectProviderError(service.searchPublicReaders('alice'), 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE');
    });

    it('sanitizes rejected provider responses and invalid JSON', async () => {
      request.mockResolvedValueOnce(response(403, { details: 'Sensitive synthetic provider diagnostic' }));
      await expectProviderError(service.lookupPublicReader('alice'), 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE');

      request.mockResolvedValueOnce(response(200, { access_token: 'synthetic-token' }));
      request.mockResolvedValueOnce({ status: 200, body: 'Invalid synthetic JSON', headers: {} });
      await expectProviderError(service.lookupPublicReader('alice'), 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE');
    });

    it('sanitizes invalid access token responses', async () => {
      request.mockResolvedValueOnce(response(200, { access_token: 'invalid synthetic credential' }));
      await expectProviderError(service.lookupPublicReader('alice'), 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE');
      expect(request).toHaveBeenCalledTimes(1);
    });

    it.each([408, 429, 503, 504])('maps temporary upstream HTTP %i to 503', async status => {
      request.mockResolvedValueOnce(response(200, { access_token: 'synthetic-token' }));
      request.mockResolvedValueOnce(response(status, { details: 'Sensitive synthetic diagnostic' }));
      await expectProviderError(service.searchPublicReaders('alice'), 503, 'IDENTITY_PROVIDER_UNAVAILABLE');
    });

    it('maps transport failures to a bounded 503', async () => {
      request.mockRejectedValueOnce(new Error('Sensitive synthetic network detail'));
      await expectProviderError(service.lookupPublicReader('alice'), 503, 'IDENTITY_PROVIDER_UNAVAILABLE');
    });

    it('destroys a response that exceeds the byte limit', async () => {
      request.mockRestore();
      const emitter = new EventEmitter();
      const incoming = Object.assign(emitter, {
        destroy: jest.fn((error: Error) => emitter.emit('error', error)),
      });
      jest.spyOn(http, 'request').mockImplementation((...args: any[]) => {
        return Object.assign(new EventEmitter(), {
          write: jest.fn(),
          end: () => {
            args[2](incoming);
            incoming.emit('data', Buffer.alloc(1024 * 1024 + 1));
          },
        }) as unknown as http.ClientRequest;
      });

      await expectProviderError(service.lookupPublicReader('alice'), 502, 'IDENTITY_PROVIDER_INVALID_RESPONSE');
      expect(incoming.destroy).toHaveBeenCalledTimes(1);
    });

    it('passes the deadline to the transport and rejects an aborted request', async () => {
      request.mockRestore();
      const deadline = new AbortController();
      const createDeadline = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
      jest.spyOn(http, 'request').mockImplementation((...args: any[]) => {
        const outgoing = Object.assign(new EventEmitter(), {
          write: jest.fn(),
          end: () => {
            args[1].signal.addEventListener('abort', () => outgoing.emit('error', new Error('test abort')));
            deadline.abort();
          },
        });
        return outgoing as unknown as http.ClientRequest;
      });

      await expectProviderError(service.lookupPublicReader('alice'), 503, 'IDENTITY_PROVIDER_UNAVAILABLE');
      expect(createDeadline).toHaveBeenCalledWith(3000);
    });
  });
});
