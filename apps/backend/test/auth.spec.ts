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

  @Roles('user', 'admin')
  appRoles() {}

  publicEndpoint() {}
}

@Roles('user')
class ControllerWithDefaultRole {
  defaultEndpoint() {}

  @Roles('admin')
  adminOnly() {}
}

function makeContext(
  request: Record<string, unknown>,
  handler = ExampleController.prototype.adminOnly,
  controller: new () => object = ExampleController,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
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

    it.each(['user', 'admin'])('allows realm %s for an ordinary endpoint', (role) => {
      const context = makeContext(
        { user: { realm_access: { roles: [role] } } },
        ExampleController.prototype.appRoles,
      );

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

    it.each(['socialbook', 'unrelated'])('rejects admin from client %s', (client) => {
      const context = makeContext({
        user: {
          resource_access: {
            [client]: { roles: ['admin'] },
          },
        },
      });

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('rejects client-only user from an ordinary endpoint', () => {
      const context = makeContext(
        {
          user: {
            resource_access: { socialbook: { roles: ['user'] } },
          },
        },
        ExampleController.prototype.appRoles,
      );

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it.each([
      ['absent realm_access', {}],
      ['null realm_access', { realm_access: null }],
      ['string realm_access', { realm_access: 'admin' }],
      ['array realm_access', { realm_access: [{ roles: ['admin'] }] }],
      ['absent roles', { realm_access: {} }],
      ['null roles', { realm_access: { roles: null } }],
      ['empty roles', { realm_access: { roles: [] } }],
      ['string roles', { realm_access: { roles: 'admin' } }],
      ['object roles', { realm_access: { roles: { admin: true } } }],
      ['mixed roles', { realm_access: { roles: ['admin', 1] } }],
    ])('rejects %s after authentication', (_description, user) => {
      expect(() => guard.canActivate(makeContext({ user }))).toThrow(ForbiddenException);
    });

    it.each(['ADMIN', 'realm-admin', 'real-admin'])('rejects realm role %s as admin', (role) => {
      const context = makeContext({ user: { realm_access: { roles: [role] } } });

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('allows realm admin alongside unrelated roles', () => {
      const context = makeContext({
        user: {
          realm_access: { roles: ['offline_access', 'admin'] },
          resource_access: { unrelated: { roles: ['other'] } },
        },
      });

      expect(guard.canActivate(context)).toBe(true);
    });

    it('rejects role claims outside the authenticated principal', () => {
      const realm_access = { roles: ['admin'] };
      const context = makeContext({
        user: {},
        body: { realm_access },
        headers: { realm_access },
      });

      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('uses the controller policy when the handler has none', () => {
      const handler = ControllerWithDefaultRole.prototype.defaultEndpoint;
      const context = makeContext(
        { user: { realm_access: { roles: ['user'] } } },
        handler,
        ControllerWithDefaultRole,
      );
      const withoutRole = makeContext(
        { user: { realm_access: { roles: [] } } },
        handler,
        ControllerWithDefaultRole,
      );

      expect(guard.canActivate(context)).toBe(true);
      expect(() => guard.canActivate(withoutRole)).toThrow(ForbiddenException);
    });

    it('uses handler policy instead of the controller policy when both exist', () => {
      const handler = ControllerWithDefaultRole.prototype.adminOnly;
      const admin = makeContext(
        { user: { realm_access: { roles: ['admin'] } } },
        handler,
        ControllerWithDefaultRole,
      );
      const user = makeContext(
        { user: { realm_access: { roles: ['user'] } } },
        handler,
        ControllerWithDefaultRole,
      );

      expect(guard.canActivate(admin)).toBe(true);
      expect(() => guard.canActivate(user)).toThrow(ForbiddenException);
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
