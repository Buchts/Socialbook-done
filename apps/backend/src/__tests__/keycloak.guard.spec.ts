import { UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { KeycloakAuthGuard } from '../auth/keycloak.guard';

type MockRequest = {
  headers: Record<string, string | undefined>;
  user?: unknown;
};

jest.mock('jose', () => ({
  createRemoteJWKSet: jest.fn(() => 'jwks'),
  jwtVerify: jest.fn(),
}));

describe('KeycloakAuthGuard', () => {
  const originalEnv = process.env;

  const makeContext = (headers: Record<string, string | undefined>) => {
    const request: MockRequest = { headers };
    return { switchToHttp: () => ({ getRequest: () => request }) };
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: 'https://keycloak.local/',
      KEYCLOAK_REALM: 'socialbook',
      KEYCLOAK_AUDIENCE: 'socialbook',
    };
    delete process.env.KEYCLOAK_BACKCHANNEL_URL;
    jest.clearAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('treats missing configuration as a server error, not an auth failure', async () => {
    delete process.env.KEYCLOAK_URL;
    const guard = new KeycloakAuthGuard();

    const result = guard.canActivate(makeContext({}) as any);
    await expect(result).rejects.toThrow('Keycloak is not configured: missing KEYCLOAK_URL');
    await expect(result).rejects.not.toBeInstanceOf(UnauthorizedException);
  });

  it('requires a realm instead of silently defaulting', async () => {
    delete process.env.KEYCLOAK_REALM;
    const guard = new KeycloakAuthGuard();

    await expect(guard.canActivate(makeContext({}) as any)).rejects.toThrow('KEYCLOAK_REALM');
  });

  it('rejects missing bearer token', async () => {
    const guard = new KeycloakAuthGuard();

    await expect(guard.canActivate(makeContext({}) as any)).rejects.toThrow(
      new UnauthorizedException('Missing bearer token'),
    );
  });

  it('rejects invalid token', async () => {
    (jwtVerify as jest.Mock).mockRejectedValue(new Error('bad'));
    const guard = new KeycloakAuthGuard();

    await expect(
      guard.canActivate(makeContext({ authorization: 'Bearer bad.token' }) as any),
    ).rejects.toThrow(new UnauthorizedException('Invalid or expired token'));
  });

  it('rejects ID tokens presented as bearer tokens', async () => {
    (jwtVerify as jest.Mock).mockResolvedValue({ payload: { typ: 'ID', preferred_username: 'mila' } });
    const guard = new KeycloakAuthGuard();

    await expect(
      guard.canActivate(makeContext({ authorization: 'Bearer id.token' }) as any),
    ).rejects.toThrow(new UnauthorizedException('Access token required'));
  });

  it('verifies issuer and audience, fetching keys over the backchannel', async () => {
    process.env.KEYCLOAK_BACKCHANNEL_URL = 'http://keycloak:8080';
    const payload = { sub: 'user-1', typ: 'Bearer', preferred_username: 'mila', exp: 2_000_000_000 };
    (jwtVerify as jest.Mock).mockResolvedValue({ payload });
    const guard = new KeycloakAuthGuard();
    const context = makeContext({ authorization: 'Bearer good.token' });

    await expect(guard.canActivate(context as any)).resolves.toBe(true);
    expect(context.switchToHttp().getRequest().user).toEqual(payload);
    expect(jwtVerify).toHaveBeenCalledWith('good.token', 'jwks', {
      issuer: 'https://keycloak.local/realms/socialbook',
      audience: 'socialbook',
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
    });
    expect((createRemoteJWKSet as jest.Mock).mock.calls[0][0].toString()).toBe(
      'http://keycloak:8080/realms/socialbook/protocol/openid-connect/certs',
    );
  });
});
