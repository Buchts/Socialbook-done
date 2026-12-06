import { KeycloakAuthService } from '../auth/keycloak-auth.service';

describe('KeycloakAuthService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: 'https://keycloak.local',
      KEYCLOAK_REALM: 'socialbook',
      KEYCLOAK_PUBLIC_CLIENT_ID: 'web',
    };
    delete process.env.ENABLE_PASSWORD_LOGIN;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('keeps password login disabled unless explicitly enabled', () => {
    const service = new KeycloakAuthService();
    expect(service.passwordLoginEnabled).toBe(false);
    process.env.ENABLE_PASSWORD_LOGIN = 'true';
    expect(service.passwordLoginEnabled).toBe(true);
  });

  it('throws when keycloak config is missing', async () => {
    delete process.env.KEYCLOAK_URL;
    const service = new KeycloakAuthService();

    await expect(service.loginWithPassword('user', 'pass')).rejects.toThrow(
      'Keycloak is not configured',
    );
  });

  it('throws a typed error without leaking the Keycloak body in the message', async () => {
    const service = new KeycloakAuthService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValue({ status: 401, body: '{"error":"invalid_grant"}', headers: {} });

    await expect(service.loginWithPassword('user', 'pass')).rejects.toMatchObject({
      message: 'Keycloak login failed',
      status: 401,
      detail: '{"error":"invalid_grant"}',
    });
  });

  it('returns token payload on success', async () => {
    const service = new KeycloakAuthService();
    jest
      .spyOn(service as any, 'request')
      .mockResolvedValue({ status: 200, body: '{"access_token":"token"}', headers: {} });

    await expect(service.loginWithPassword('user', 'pass')).resolves.toEqual({
      access_token: 'token',
    });
  });
});
