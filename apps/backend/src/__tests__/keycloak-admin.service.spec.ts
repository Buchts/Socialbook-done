import { KeycloakAdminService } from '../auth/keycloak-admin.service';
import { KeycloakRequestError } from '../auth/keycloak-http';

const tokenResponse = (expiresIn = 300) => ({
  status: 200,
  body: JSON.stringify({ access_token: 'token', expires_in: expiresIn }),
  headers: {},
});

describe('KeycloakAdminService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: 'https://keycloak.local',
      KEYCLOAK_REALM: 'socialbook',
      KEYCLOAK_AUDIENCE: 'socialbook',
      KEYCLOAK_ADMIN_CLIENT_ID: 'socialbook-admin',
      KEYCLOAK_ADMIN_CLIENT_SECRET: 'secret',
    };
    delete process.env.KEYCLOAK_BACKCHANNEL_URL;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('throws when the admin client is not configured', async () => {
    delete process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;
    const service = new KeycloakAdminService();

    await expect(
      service.createUser({ username: 'mila', password: 'pass', email: 'm@example.com' }),
    ).rejects.toThrow('Keycloak admin client is not configured');
  });

  it('rejects placeholder secrets', async () => {
    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET = 'CHANGE_ME';
    const service = new KeycloakAdminService();

    await expect(service.searchUsers('mi')).rejects.toThrow('Keycloak admin client is not configured');
  });

  it('creates users with a service-account token via the backchannel', async () => {
    process.env.KEYCLOAK_BACKCHANNEL_URL = 'http://keycloak:8080';
    const service = new KeycloakAdminService();
    const request = jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 201, body: '', headers: {} });

    await expect(
      service.createUser({ username: 'mila', password: 'pass', email: 'm@example.com' }),
    ).resolves.toBeUndefined();
    expect(String(request.mock.calls[0][1])).toBe(
      'http://keycloak:8080/realms/socialbook/protocol/openid-connect/token',
    );
    expect(String(request.mock.calls[1][1])).toBe('http://keycloak:8080/admin/realms/socialbook/users');
  });

  it('reports Keycloak conflicts with their status', async () => {
    const service = new KeycloakAdminService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 409, body: '{"errorMessage":"User exists"}', headers: {} });

    const result = service.createUser({ username: 'mila', password: 'pass' });
    await expect(result).rejects.toBeInstanceOf(KeycloakRequestError);
    await expect(result).rejects.toMatchObject({ status: 409, message: 'Failed to create user' });
  });

  it('caches the service-account token between calls', async () => {
    const service = new KeycloakAdminService();
    const request = jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 200, body: '[]', headers: {} })
      .mockResolvedValueOnce({ status: 200, body: '[]', headers: {} });

    await service.findUserByUsername('a');
    await service.findUserByUsername('b');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('drops the cached token after a 401', async () => {
    const service = new KeycloakAdminService();
    const request = jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 401, body: '', headers: {} })
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 200, body: '[]', headers: {} });

    await expect(service.findUserByUsername('a')).rejects.toMatchObject({ status: 401 });
    await expect(service.findUserByUsername('a')).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('finds users by username', async () => {
    const service = new KeycloakAdminService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 200, body: '[{"id":"1","username":"mila"}]', headers: {} });

    await expect(service.findUserByUsername('mila')).resolves.toEqual({ id: '1', username: 'mila' });
  });

  it('searches users without exposing email addresses', async () => {
    const service = new KeycloakAdminService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({
        status: 200,
        body: '[{"id":"1","username":"mila","firstName":"M","lastName":"L","email":"m@x.io"}]',
        headers: {},
      });

    await expect(service.searchUsers('mi')).resolves.toEqual([
      { id: '1', username: 'mila', firstName: 'M', lastName: 'L' },
    ]);
  });

  it('updates only the enabled flag', async () => {
    const service = new KeycloakAdminService();
    const request = jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 200, body: '[{"id":"1","username":"mila"}]', headers: {} })
      .mockResolvedValueOnce({ status: 204, body: '', headers: {} });

    await expect(service.setUserEnabled('mila', false)).resolves.toBe(true);
    expect(request.mock.calls[2][0]).toBe('PUT');
    expect(request.mock.calls[2][3]).toBe('{"enabled":false}');
  });

  it('returns false when deleting an unknown user', async () => {
    const service = new KeycloakAdminService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce({ status: 200, body: '[]', headers: {} });

    await expect(service.deleteUserByUsername('ghost')).resolves.toBe(false);
  });

  it('rejects token responses without access_token', async () => {
    const service = new KeycloakAdminService();
    jest.spyOn(service as any, 'request').mockResolvedValueOnce({ status: 200, body: '{}', headers: {} });

    await expect((service as any).fetchAdminToken()).rejects.toThrow(
      'Keycloak token response missing access_token',
    );
  });

  it('explains a failed service-account login', async () => {
    const service = new KeycloakAdminService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValueOnce({ status: 401, body: '{"error":"unauthorized_client"}', headers: {} });

    await expect((service as any).fetchAdminToken()).rejects.toThrow(
      'Keycloak service-account token request failed (401)',
    );
  });
});
