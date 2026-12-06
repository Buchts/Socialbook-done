import { Injectable } from '@nestjs/common';
import { readKeycloakConfig, realmEndpoint } from './keycloak-config';
import { isSuccess, keycloakRequest, KeycloakRequestError } from './keycloak-http';

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  token_type?: string;
  scope?: string;
};

/**
 * Username/password login (OAuth2 Resource Owner Password grant) against the
 * public client. Development/testing only: it is disabled unless
 * ENABLE_PASSWORD_LOGIN=true and the client has Direct Access Grants enabled.
 * The browser app uses the Authorization Code + PKCE flow via keycloak-js.
 */
@Injectable()
export class KeycloakAuthService {
  get passwordLoginEnabled() {
    return process.env.ENABLE_PASSWORD_LOGIN === 'true';
  }

  async loginWithPassword(username: string, password: string): Promise<TokenResponse> {
    const config = readKeycloakConfig();
    if (!config.publicClientId) {
      throw new Error('Keycloak public client is not configured');
    }

    const result = await this.request(
      'POST',
      realmEndpoint(config, 'protocol/openid-connect/token'),
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'password',
        client_id: config.publicClientId,
        username,
        password,
      }).toString(),
    );

    if (!isSuccess(result)) {
      throw new KeycloakRequestError('Keycloak login failed', result.status, result.body);
    }

    return JSON.parse(result.body || '{}') as TokenResponse;
  }

  // Indirection kept so tests can stub network calls.
  private request(method: string, url: URL, headers: Record<string, string>, body?: string) {
    return keycloakRequest(method, url, headers, body);
  }
}
