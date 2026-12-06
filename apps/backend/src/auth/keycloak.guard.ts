import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { KeycloakConfig, readKeycloakConfig, realmEndpoint } from './keycloak-config';

type AuthRequest = {
  headers: Record<string, string | string[] | undefined>;
  user?: unknown;
};

/**
 * Verifies a Keycloak access token:
 * - signature against the realm JWKS (fetched over the backchannel URL),
 * - `iss` equals the public issuer, `aud` contains KEYCLOAK_AUDIENCE,
 * - `typ` is `Bearer` (rejects ID and refresh tokens).
 * The verified payload is attached as `request.user`.
 */
@Injectable()
export class KeycloakAuthGuard implements CanActivate {
  private config?: KeycloakConfig;
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  private ensureConfig() {
    if (this.config && this.jwks) {
      return;
    }
    // Throws a plain Error (HTTP 500): missing configuration is a server fault,
    // not a client authentication failure.
    this.config = readKeycloakConfig();
    this.jwks = createRemoteJWKSet(realmEndpoint(this.config, 'protocol/openid-connect/certs'));
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    this.ensureConfig();

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const rawHeader = request.headers.authorization || request.headers.Authorization;
    const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(token, this.jwks!, {
        issuer: this.config!.issuer,
        audience: this.config!.audience,
      }));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (payload.typ !== 'Bearer') {
      throw new UnauthorizedException('Access token required');
    }

    request.user = payload;
    return true;
  }
}
