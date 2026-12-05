
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';

type AuthRequest = {
  headers: Record<string, string | string[] | undefined>;
  user?: unknown;
};

@Injectable()
export class KeycloakAuthGuard implements CanActivate {
  private jwks?: ReturnType<typeof createRemoteJWKSet>;
  private issuer?: string;
  private audience?: string;
  private clientId?: string;

  private ensureConfig(): void {
    if (this.jwks && this.issuer && this.audience && this.clientId) {
      return;
    }

    const keycloakUrl = process.env.KEYCLOAK_URL?.trim();
    const realm = process.env.KEYCLOAK_REALM?.trim();
    const audience = process.env.KEYCLOAK_AUDIENCE?.trim();
    const clientId = process.env.KEYCLOAK_PUBLIC_CLIENT_ID?.trim();

    if (!keycloakUrl || !realm || !audience || !clientId) {
      throw new UnauthorizedException(
        'Authentication configuration is incomplete',
      );
    }

    this.issuer = `${keycloakUrl.replace(/\/+$/, '')}/realms/${realm}`;
    this.audience = audience;
    this.clientId = clientId;

    this.jwks = createRemoteJWKSet(
      new URL(`${this.issuer}/protocol/openid-connect/certs`),
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    this.ensureConfig();

    const request = context.switchToHttp().getRequest<AuthRequest>();

    const authHeader =
      request.headers.authorization || request.headers.Authorization;

    if (
      typeof authHeader !== 'string' ||
      !authHeader.toLowerCase().startsWith('bearer ')
    ) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const token = authHeader.slice(7).trim();

    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    try {
      const { payload } = await jwtVerify(token, this.jwks!, {
        issuer: this.issuer!,
        audience: this.audience!,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'iat', 'typ', 'azp'],
      });

      if (
        typeof payload.sub !== 'string' ||
        payload.sub.trim().length === 0
      ) {
        throw new Error('Invalid subject');
      }

      if (payload.typ !== 'Bearer') {
        throw new Error('Invalid token type');
      }

      if (payload.azp !== this.clientId) {
        throw new Error('Invalid authorized party');
      }

      request.user = payload;

      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
