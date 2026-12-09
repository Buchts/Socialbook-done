import { UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { KeycloakAuthGuard } from '../auth/keycloak.guard';
import { readKeycloakConfig } from '../auth/keycloak-config';

// Real JWT signatures and claims; only the transport used to obtain JWKS is replaced.
describe('KeycloakAuthGuard with signed tokens', () => {
  const config = readKeycloakConfig({
    KEYCLOAK_URL: 'https://keycloak.example',
    KEYCLOAK_REALM: 'socialbook',
    KEYCLOAK_AUDIENCE: 'socialbook',
  });
  let trusted: Awaited<ReturnType<typeof generateKeyPair>>;
  let untrusted: Awaited<ReturnType<typeof generateKeyPair>>;
  let jwks: ReturnType<typeof createLocalJWKSet>;

  beforeAll(async () => {
    trusted = await generateKeyPair('RS256');
    untrusted = await generateKeyPair('RS256');
    const publicJwk = await exportJWK(trusted.publicKey);
    jwks = createLocalJWKSet({ keys: [{ ...publicJwk, kid: 'test-key', use: 'sig' }] });
  }, 15000);

  const issueToken = (overrides: Partial<JWTPayload> = {}, wrongKey = false, alg = 'RS256') => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      iss: config.issuer,
      aud: config.audience,
      sub: 'test-user-id',
      preferred_username: 'reader',
      typ: 'Bearer',
      iat: now,
      exp: now + 300,
      ...overrides,
    })
      .setProtectedHeader({ alg, kid: 'test-key' })
      .sign(wrongKey ? untrusted.privateKey : trusted.privateKey);
  };

  const verify = (token: string) => {
    const guard = Object.assign(new KeycloakAuthGuard(), { config, jwks });
    const request = { headers: { authorization: `Bearer ${token}` }, user: undefined as unknown };
    const context = { switchToHttp: () => ({ getRequest: () => request }) };
    return { result: guard.canActivate(context as any), request };
  };

  it('accepts a valid signed access token and attaches the verified identity', async () => {
    const { result, request } = verify(await issueToken());
    await expect(result).resolves.toBe(true);
    expect(request.user).toMatchObject({ sub: 'test-user-id', preferred_username: 'reader' });
  });

  const invalidClaims: [string, Partial<JWTPayload>][] = [
    ['expired token', { exp: 1 }],
    ['missing expiration', { exp: undefined }],
    ['wrong issuer', { iss: 'https://wrong.example' }],
    ['wrong audience', { aud: 'other-api' }],
    ['missing subject', { sub: undefined }],
    ['empty subject', { sub: '' }],
    ['missing username', { preferred_username: undefined }],
    ['empty username', { preferred_username: ' ' }],
    ['ID token', { typ: 'ID' }],
    ['refresh token', { typ: 'Refresh' }],
  ];

  it.each(invalidClaims)('rejects %s', async (_name, claims) => {
    const { result, request } = verify(await issueToken(claims));
    await expect(result).rejects.toBeInstanceOf(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });

  it('rejects a signature from an untrusted key', async () => {
    await expect(verify(await issueToken({}, true)).result).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a valid RSA signature using a disallowed algorithm', async () => {
    await expect(verify(await issueToken({}, false, 'PS256')).result).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
