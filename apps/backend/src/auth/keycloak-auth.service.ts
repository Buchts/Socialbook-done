import { createHash, randomBytes } from 'crypto';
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

export type AuthorizationRequest = {
  url: string;
  state: string;
  codeVerifier: string;
};

const base64url = (buffer: Buffer) => buffer.toString('base64url');

/**
 * Server-side authentication against Keycloak. Keycloak stays the identity
 * provider and password store; the browser app never talks to it directly.
 *
 * - Password sign-in: OAuth2 password grant against the public client. Enabled
 *   with ENABLE_PASSWORD_LOGIN=true; the client needs Direct Access Grants.
 * - GitHub sign-in: Authorization Code + PKCE with `kc_idp_hint`, so Keycloak
 *   forwards straight to GitHub without showing its own login page. Enabled
 *   with ENABLE_GITHUB_LOGIN=true; the realm needs a GitHub identity provider
 *   (alias KEYCLOAK_GITHUB_IDP_ALIAS, default "github").
 * - Session refresh and logout for tokens issued by either flow.
 */
@Injectable()
export class KeycloakAuthService {
  get passwordLoginEnabled() {
    return process.env.ENABLE_PASSWORD_LOGIN === 'true';
  }

  get githubLoginEnabled() {
    return process.env.ENABLE_GITHUB_LOGIN === 'true';
  }

  get githubIdpAlias() {
    return process.env.KEYCLOAK_GITHUB_IDP_ALIAS?.trim() || 'github';
  }

  async loginWithPassword(username: string, password: string): Promise<TokenResponse> {
    return this.tokenRequest(
      { grant_type: 'password', username, password },
      'Keycloak login failed',
    );
  }

  async refresh(refreshToken: string): Promise<TokenResponse> {
    return this.tokenRequest(
      { grant_type: 'refresh_token', refresh_token: refreshToken },
      'Keycloak session refresh failed',
    );
  }

  async logout(refreshToken: string): Promise<void> {
    const config = readKeycloakConfig();
    const clientId = this.requirePublicClient(config.publicClientId);
    const result = await this.request(
      'POST',
      realmEndpoint(config, 'protocol/openid-connect/logout'),
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ client_id: clientId, refresh_token: refreshToken }).toString(),
    );
    if (!isSuccess(result)) {
      throw new KeycloakRequestError('Keycloak logout failed', result.status, result.body);
    }
  }

  /**
   * Builds the browser-facing authorize URL for an identity provider. The
   * caller must keep `state` and `codeVerifier` (e.g. in an httpOnly cookie).
   */
  createAuthorizationRequest(redirectUri: string, idpHint: string): AuthorizationRequest {
    const config = readKeycloakConfig();
    const clientId = this.requirePublicClient(config.publicClientId);
    const state = base64url(randomBytes(24));
    const codeVerifier = base64url(randomBytes(32));
    const codeChallenge = base64url(createHash('sha256').update(codeVerifier).digest());

    // Browser-facing URL (KEYCLOAK_URL), not the back-channel address.
    const url = new URL(`${config.url}/realms/${config.realm}/protocol/openid-connect/auth`);
    url.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      scope: 'openid profile email',
      redirect_uri: redirectUri,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      kc_idp_hint: idpHint,
    }).toString();

    return { url: url.toString(), state, codeVerifier };
  }

  async exchangeAuthorizationCode(
    code: string,
    redirectUri: string,
    codeVerifier: string,
  ): Promise<TokenResponse> {
    return this.tokenRequest(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      },
      'Keycloak code exchange failed',
    );
  }

  private async tokenRequest(params: Record<string, string>, failureMessage: string) {
    const config = readKeycloakConfig();
    const clientId = this.requirePublicClient(config.publicClientId);
    const result = await this.request(
      'POST',
      realmEndpoint(config, 'protocol/openid-connect/token'),
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ ...params, client_id: clientId }).toString(),
    );

    if (!isSuccess(result)) {
      throw new KeycloakRequestError(failureMessage, result.status, result.body);
    }

    return JSON.parse(result.body || '{}') as TokenResponse;
  }

  private requirePublicClient(clientId?: string) {
    if (!clientId) {
      throw new Error('Keycloak public client is not configured');
    }
    return clientId;
  }

  // Indirection kept so tests can stub network calls.
  private request(method: string, url: URL, headers: Record<string, string>, body?: string) {
    return keycloakRequest(method, url, headers, body);
  }
}
