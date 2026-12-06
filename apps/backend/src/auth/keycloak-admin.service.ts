import { Injectable } from '@nestjs/common';
import { adminEndpoint, KeycloakConfig, readKeycloakConfig, realmEndpoint } from './keycloak-config';
import { isSuccess, keycloakRequest, KeycloakHttpResponse, KeycloakRequestError } from './keycloak-http';

type SignupPayload = {
  username: string;
  email?: string;
  password: string;
  firstName?: string;
  lastName?: string;
};

type AdminConfig = KeycloakConfig & { clientId: string; clientSecret: string };

/** Refresh the service-account token this long before Keycloak expires it. */
const TOKEN_EXPIRY_MARGIN_MS = 30_000;

/**
 * Talks to the Keycloak Admin REST API with the confidential
 * `KEYCLOAK_ADMIN_CLIENT_ID` service account (client-credentials grant).
 * The service account needs realm-management roles
 * manage-users, view-users and query-users.
 */
@Injectable()
export class KeycloakAdminService {
  private config?: AdminConfig;
  private cachedToken?: { value: string; expiresAt: number };

  private loadConfig(): AdminConfig {
    if (this.config) {
      return this.config;
    }

    const clientId = process.env.KEYCLOAK_ADMIN_CLIENT_ID?.trim();
    const clientSecret = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret || clientSecret === 'CHANGE_ME') {
      throw new Error(
        'Keycloak admin client is not configured. Set KEYCLOAK_ADMIN_CLIENT_ID and KEYCLOAK_ADMIN_CLIENT_SECRET.',
      );
    }

    this.config = { ...readKeycloakConfig(), clientId, clientSecret };
    return this.config;
  }

  async createUser(payload: SignupPayload) {
    const config = this.loadConfig();
    const body = JSON.stringify({
      username: payload.username,
      email: payload.email || undefined,
      firstName: payload.firstName || undefined,
      lastName: payload.lastName || undefined,
      enabled: true,
      credentials: [{ type: 'password', value: payload.password, temporary: false }],
    });

    const result = await this.authorized('POST', adminEndpoint(config, 'users'), body);
    this.assertOk(result, 'Failed to create user');
  }

  async findUserByUsername(username: string) {
    const config = this.loadConfig();
    const endpoint = adminEndpoint(config, 'users');
    endpoint.searchParams.set('username', username);
    endpoint.searchParams.set('exact', 'true');

    const result = await this.authorized('GET', endpoint);
    this.assertOk(result, 'Failed to load user');

    const users = JSON.parse(result.body || '[]');
    return Array.isArray(users) && users.length > 0 ? users[0] : null;
  }

  async searchUsers(search: string) {
    const config = this.loadConfig();
    const endpoint = adminEndpoint(config, 'users');
    endpoint.searchParams.set('search', search);
    endpoint.searchParams.set('max', '20');

    const result = await this.authorized('GET', endpoint);
    this.assertOk(result, 'Failed to search users');

    const users = JSON.parse(result.body || '[]');
    if (!Array.isArray(users)) {
      return [];
    }
    return users.map((user) => ({
      id: user.id,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
    }));
  }

  async deleteUserByUsername(username: string) {
    const config = this.loadConfig();
    const user = await this.findUserByUsername(username);
    if (!user?.id) {
      return false;
    }
    const result = await this.authorized('DELETE', adminEndpoint(config, `users/${user.id}`));
    this.assertOk(result, 'Failed to delete user');
    return true;
  }

  async setUserEnabled(username: string, enabled: boolean) {
    const config = this.loadConfig();
    const user = await this.findUserByUsername(username);
    if (!user?.id) {
      return false;
    }
    // Keycloak's PUT /users/{id} only updates the fields that are sent.
    const result = await this.authorized(
      'PUT',
      adminEndpoint(config, `users/${user.id}`),
      JSON.stringify({ enabled }),
    );
    this.assertOk(result, 'Failed to update user');
    return true;
  }

  private async authorized(method: string, url: URL, body?: string) {
    const token = await this.fetchAdminToken();
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body) {
      headers['Content-Type'] = 'application/json';
    }
    const result = await this.request(method, url, headers, body);
    if (result.status === 401) {
      // Token revoked or realm keys rotated: drop the cache so the next call re-authenticates.
      this.cachedToken = undefined;
    }
    return result;
  }

  private async fetchAdminToken() {
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }

    const config = this.loadConfig();
    const result = await this.request(
      'POST',
      realmEndpoint(config, 'protocol/openid-connect/token'),
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }).toString(),
    );

    if (!isSuccess(result)) {
      throw new KeycloakRequestError(
        `Keycloak service-account token request failed (${result.status}). Check that client "${config.clientId}" is confidential with service accounts enabled and the secret is correct.`,
        result.status,
        result.body,
      );
    }

    const data = JSON.parse(result.body || '{}');
    if (!data.access_token) {
      throw new Error('Keycloak token response missing access_token');
    }
    const lifetimeMs = (Number(data.expires_in) || 60) * 1000;
    this.cachedToken = {
      value: data.access_token as string,
      expiresAt: Date.now() + Math.max(lifetimeMs - TOKEN_EXPIRY_MARGIN_MS, 0),
    };
    return this.cachedToken.value;
  }

  private assertOk(result: KeycloakHttpResponse, message: string) {
    if (!isSuccess(result)) {
      throw new KeycloakRequestError(message, result.status, result.body);
    }
  }

  // Indirection kept so tests can stub network calls.
  private request(method: string, url: URL, headers: Record<string, string>, body?: string) {
    return keycloakRequest(method, url, headers, body);
  }
}
