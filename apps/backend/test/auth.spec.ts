import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

import { Reflector } from '@nestjs/core';
import { jwtVerify, createRemoteJWKSet } from 'jose';

import { Roles } from '../src/auth/roles.decorator';
import { RolesGuard } from '../src/auth/roles.guard';
import { KeycloakAuthGuard } from '../src/auth/keycloak.guard';

jest.mock('jose', () => ({
  jwtVerify: jest.fn(),
  createRemoteJWKSet: jest.fn(),
}));

class ExampleController {
  @Roles('admin')
  adminOnly() {}

  publicEndpoint() {}
}

function makeContext(
  request: Record<string, unknown>,
  handler = ExampleController.prototype.adminOnly,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => ExampleController,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('Authentication and authorization', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.KEYCLOAK_URL = 'http://localhost:8081';
    process.env.KEYCLOAK_REALM = 'Userenter';
    process.env.KEYCLOAK_PUBLIC_CLIENT_ID = 'socialbook';
    process.env.KEYCLOAK_AUDIENCE = 'socialbook-api';

    (jwtVerify as unknown as jest.Mock).mockReset();
    (createRemoteJWKSet as unknown as jest.Mock)
      .mockReturnValue(jest.fn());
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('RolesGuard', () => {
    const guard = new RolesGuard(new Reflector());

    it('allows endpoints without required roles', () => {
      expect(guard.canActivate(makeContext(
        {},
        ExampleController.prototype.publicEndpoint,
      ))).toBe(true);
    });

    it('allows an administrator with a realm role', () => {
      const context = makeContext({
        user: { realm_access: { roles: ['admin'] } },
      });

      expect(guard.canActivate(context)).toBe(true);
    });

    it('rejects a regular user from an admin endpoint', () => {
      const context = makeContext({
        user: { realm_access: { roles: ['user'] } },
      });

      expect(() => guard.canActivate(context))
        .toThrow(ForbiddenException);
    });

    it('rejects requests without user information', () => {
      expect(() => guard.canActivate(makeContext({})))
        .toThrow(ForbiddenException);
    });

    it('accepts an admin role from the configured client', () => {
      const context = makeContext({
        user: {
          resource_access: {
            socialbook: { roles: ['admin'] },
          },
        },
      });

      expect(guard.canActivate(context)).toBe(true);
    });

    it('rejects roles from an unrelated client', () => {
      const context = makeContext({
        user: {
          resource_access: {
            unrelated: { roles: ['admin'] },
          },
        },
      });

      expect(() => guard.canActivate(context))
        .toThrow(ForbiddenException);
    });

    it('rejects client roles when no client ID is configured', () => {
      delete process.env.KEYCLOAK_PUBLIC_CLIENT_ID;

      const context = makeContext({
        user: {
          resource_access: {
            socialbook: { roles: ['admin'] },
          },
        },
      });

      expect(() => guard.canActivate(context))
        .toThrow(ForbiddenException);
    });
  });

  describe('KeycloakAuthGuard', () => {
    it('rejects missing Keycloak configuration', async () => {
      delete process.env.KEYCLOAK_URL;

      await expect(new KeycloakAuthGuard().canActivate(
        makeContext({ headers: {} }),
      )).rejects.toThrow(UnauthorizedException);
    });

    it('rejects a missing bearer token', async () => {
      await expect(new KeycloakAuthGuard().canActivate(
        makeContext({ headers: {} }),
      )).rejects.toThrow('Missing bearer token');
    });

    it('rejects an unsupported authorization scheme', async () => {
      await expect(new KeycloakAuthGuard().canActivate(
        makeContext({
          headers: { authorization: 'Basic example' },
        }),
      )).rejects.toThrow('Missing bearer token');
    });

    it('rejects an empty bearer token', async () => {
      await expect(new KeycloakAuthGuard().canActivate(
        makeContext({
          headers: { authorization: 'Bearer   ' },
        }),
      )).rejects.toThrow('Missing bearer token');
    });

    it('rejects a token when verification fails', async () => {
      (jwtVerify as unknown as jest.Mock)
        .mockRejectedValue(new Error('Invalid signature'));

      await expect(new KeycloakAuthGuard().canActivate(
        makeContext({
          headers: { authorization: 'Bearer invalid-token' },
        }),
      )).rejects.toThrow('Invalid or expired token');
    });

    it('attaches the verified payload to the request', async () => {
      const payload = {
        sub: 'synthetic-user-id',
        typ: 'Bearer',
        azp: 'socialbook',
        iat: 1700000000,
        exp: 1700003600,
        preferred_username: 'alice',
      };

      (jwtVerify as unknown as jest.Mock)
        .mockResolvedValue({ payload });

      const request = {
        headers: { authorization: 'Bearer example-token' },
      };

      expect(await new KeycloakAuthGuard().canActivate(
        makeContext(request),
      )).toBe(true);

      expect(request).toHaveProperty('user', payload);
    });

    it('passes the configured issuer and audience to JWT verification', async () => {
      process.env.KEYCLOAK_AUDIENCE = 'socialbook-api';

      (jwtVerify as unknown as jest.Mock)
        .mockResolvedValue({
          payload: {
            sub: 'alice',
            typ: 'Bearer',
            azp: 'socialbook',
            iat: 1700000000,
            exp: 1700003600,
          },
        });

      await new KeycloakAuthGuard().canActivate(
        makeContext({
          headers: { authorization: 'Bearer example-token' },
        }),
      );

      expect(jwtVerify).toHaveBeenCalledWith(
        'example-token',
        expect.any(Function),
        {
          issuer: 'http://localhost:8081/realms/Userenter',
          audience: 'socialbook-api',
          algorithms: ['RS256'],
          requiredClaims: ['sub', 'exp', 'iat', 'typ', 'azp'],
        },
      );
    });
  });
});
