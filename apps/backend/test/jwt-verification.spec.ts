import { ExecutionContext } from '@nestjs/common';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import {
  SignJWT,
  generateKeyPair,
  exportJWK,
  JWTPayload,
  KeyLike,
} from 'jose';

import { KeycloakAuthGuard } from '../src/auth/keycloak.guard';

jest.setTimeout(15000);

describe('Real JWT verification', () => {
  const originalEnv = process.env;

  let server: Server;
  let privateKey: KeyLike;
  let wrongPrivateKey: KeyLike;
  let issuer: string;
  let baseUrl: string;

  const audience = 'socialbook-api';
  const clientId = 'socialbook';

  beforeAll(async () => {
    const keys = await generateKeyPair('RS256');
    const wrongKeys = await generateKeyPair('RS256');

    privateKey = keys.privateKey;
    wrongPrivateKey = wrongKeys.privateKey;

    const publicJwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: 'test-key',
      alg: 'RS256',
      use: 'sig',
    };

    server = createServer((req, res) => {
      if (
        req.url !==
        '/realms/Userenter/protocol/openid-connect/certs'
      ) {
        res.writeHead(404);
        res.end();
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'application/json',
      });

      res.end(JSON.stringify({ keys: [publicJwk] }));
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address() as AddressInfo;

    baseUrl = `http://127.0.0.1:${address.port}`;
    issuer = `${baseUrl}/realms/Userenter`;
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_URL: baseUrl,
      KEYCLOAK_REALM: 'Userenter',
      KEYCLOAK_AUDIENCE: audience,
      KEYCLOAK_PUBLIC_CLIENT_ID: clientId,
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close(err => err ? reject(err) : resolve());
      });
    }
  });

  function validPayload(): JWTPayload {
    const now = Math.floor(Date.now() / 1000);

    return {
      iss: issuer,
      aud: audience,
      sub: 'test-user-id',
      iat: now,
      exp: now + 300,
      typ: 'Bearer',
      azp: clientId,
      realm_access: {
        roles: ['user'],
      },
    };
  }

  async function sign(
    payload: JWTPayload,
    key: KeyLike | Uint8Array = privateKey,
    algorithm = 'RS256',
  ): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({
        alg: algorithm,
        kid: 'test-key',
      })
      .sign(key);
  }

  function requestContext(token: string) {
    const request = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;

    return { request, context };
  }

  async function verify(token: string) {
    const { context } = requestContext(token);
    return new KeycloakAuthGuard().canActivate(context);
  }

  it('accepts a correctly signed access token', async () => {
    const payload = validPayload();
    const token = await sign(payload);
    const { request, context } = requestContext(token);

    expect(
      await new KeycloakAuthGuard().canActivate(context)
    ).toBe(true);

    expect(request).toHaveProperty('user', payload);
  });

  it('accepts multiple audiences containing socialbook-api',
    async () => {
      const token = await sign({
        ...validPayload(),
        aud: ['account', audience],
      });

      await expect(verify(token)).resolves.toBe(true);
    }
  );

  it.each([
    ['incorrect issuer', { iss: 'https://other.example.com' }],
    ['incorrect audience', { aud: 'other-api' }],
    ['expired token', { exp: 1 }],
    ['future not-before claim', { nbf: 4102444800 }],
    ['empty subject', { sub: '' }],
    ['whitespace subject', { sub: '   ' }],
    ['ID token', { typ: 'ID' }],
    ['refresh token', { typ: 'Refresh' }],
    ['incorrect authorized party', { azp: 'other-client' }],
  ])('rejects %s', async (_name, changes) => {
    const token = await sign({
      ...validPayload(),
      ...changes,
    });

    await expect(verify(token))
      .rejects.toThrow('Invalid or expired token');
  });

  it.each([
    'sub', 'exp', 'iat', 'typ', 'azp', 'iss', 'aud'
  ])('rejects a token missing %s', async (claim) => {
    const payload = validPayload();
    delete payload[claim];

    const token = await sign(payload);

    await expect(verify(token))
      .rejects.toThrow('Invalid or expired token');
  });

  it('rejects an invalid RSA signature', async () => {
    const token = await sign(
      validPayload(),
      wrongPrivateKey
    );

    await expect(verify(token))
      .rejects.toThrow('Invalid or expired token');
  });

  it('rejects an unauthorized signing algorithm', async () => {
    const token = await sign(
      validPayload(),
      new Uint8Array(32).fill(42),
      'HS256'
    );

    await expect(verify(token))
      .rejects.toThrow('Invalid or expired token');
  });

  it('rejects a malformed token', async () => {
    await expect(verify('invalid.jwt.token'))
      .rejects.toThrow('Invalid or expired token');
  });

  it.each([
    'KEYCLOAK_URL',
    'KEYCLOAK_REALM',
    'KEYCLOAK_AUDIENCE',
    'KEYCLOAK_PUBLIC_CLIENT_ID',
  ])('fails closed without %s', async (variable) => {
    const token = await sign(validPayload());

    delete process.env[variable];

    await expect(verify(token))
      .rejects.toThrow(
        'Authentication configuration is incomplete'
      );
  });
});
