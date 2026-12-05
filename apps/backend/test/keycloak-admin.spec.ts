import { KeycloakAdminService } from '../src/auth/keycloak-admin.service';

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

    await expect(service.searchUsers('alice'))
      .resolves.toMatchObject([
        { id: 'alice-id', username: 'alice' },
      ]);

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
  });

  it.each([
    'KEYCLOAK_URL',
    'KEYCLOAK_REALM',
    'KEYCLOAK_ADMIN_CLIENT_ID',
    'KEYCLOAK_ADMIN_CLIENT_SECRET',
  ])('rejects missing configuration: %s', async key => {
    delete process.env[key];

    await expect(service.searchUsers('alice'))
      .rejects.toThrow(
        'Keycloak administrative client credentials are not configured',
      );

    expect(request).not.toHaveBeenCalled();
  });

  it('rejects placeholder secrets', async () => {
    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET = 'CHANGE_ME';

    await expect(service.searchUsers('alice'))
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

    await expect(service.searchUsers('alice'))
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

    await expect(service.searchUsers('alice'))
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

    await expect(service.searchUsers('alice'))
      .rejects.toMatchObject({ status: 403 });
  });
});
