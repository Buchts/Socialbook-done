import { Injectable } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import type { IncomingHttpHeaders } from 'http';

type KeycloakConfig = {
  url: string;
  realm: string;
  clientId: string;
  clientSecret: string;
};

@Injectable()
export class KeycloakAdminService {
  private config?: KeycloakConfig;
  private tokenUrl?: URL;

  private loadConfig() {
    if (this.config && this.tokenUrl) {
      return;
    }

    const url = process.env.KEYCLOAK_URL?.trim().replace(/\/+$/, '');
    const realm = process.env.KEYCLOAK_REALM?.trim();
    const clientId = process.env.KEYCLOAK_ADMIN_CLIENT_ID?.trim();
    const clientSecret = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;

    if (!url || !realm || !clientId ||
        !clientSecret || !clientSecret.trim() ||
        clientSecret.trim() === 'CHANGE_ME') {
      throw new Error(
        'Keycloak administrative client credentials are not configured',
      );
    }

    this.config = { url, realm, clientId, clientSecret };
    this.tokenUrl = new URL(
      `${url}/realms/${realm}/protocol/openid-connect/token`,
    );
  }

  async findUserByUsername(username: string) {
    this.loadConfig();
    const token = await this.fetchAdminToken();
    const { url, realm } = this.config!;
    const endpoint = new URL(`${url}/admin/realms/${realm}/users`);
    endpoint.searchParams.set('username', username);
    endpoint.searchParams.set('exact', 'true');

    const result = await this.request('GET', endpoint, {
      Authorization: `Bearer ${token}`,
    });

    if (result.status < 200 || result.status >= 300) {
      const detail = result.body || 'Failed to load user';
      const error = new Error(detail);
      (error as any).status = result.status;
      throw error;
    }

    const users = JSON.parse(result.body || '[]');
    if (!Array.isArray(users) || users.length === 0) {
      return null;
    }
    return users[0];
  }

  async searchUsers(search: string) {
    this.loadConfig();
    const token = await this.fetchAdminToken();
    const { url, realm } = this.config!;
    const endpoint = new URL(`${url}/admin/realms/${realm}/users`);
    endpoint.searchParams.set('search', search);

    const result = await this.request('GET', endpoint, {
      Authorization: `Bearer ${token}`,
    });

    if (result.status < 200 || result.status >= 300) {
      const detail = result.body || 'Failed to search users';
      const error = new Error(detail);
      (error as any).status = result.status;
      throw error;
    }

    const users = JSON.parse(result.body || '[]');
    if (!Array.isArray(users)) {
      return [];
    }

    return users.map((user) => ({
      id: user.id,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
    }));
  }

  async deleteUserByUsername(username: string) {
    this.loadConfig();
    const user = await this.findUserByUsername(username);
    if (!user?.id) {
      return false;
    }
    const token = await this.fetchAdminToken();
    const { url, realm } = this.config!;
    const endpoint = new URL(`${url}/admin/realms/${realm}/users/${user.id}`);

    const result = await this.request('DELETE', endpoint, {
      Authorization: `Bearer ${token}`,
    });

    if (result.status === 200 || result.status === 204) {
      return true;
    }

    const detail = result.body || 'Failed to delete user';
    const error = new Error(detail);
    (error as any).status = result.status;
    throw error;
  }

  async setUserEnabled(username: string, enabled: boolean) {
    this.loadConfig();
    const user = await this.findUserByUsername(username);
    if (!user?.id) {
      return false;
    }

    const token = await this.fetchAdminToken();
    const { url, realm } = this.config!;
    const endpoint = new URL(`${url}/admin/realms/${realm}/users/${user.id}`);

    const existing = await this.fetchUserById(user.id, token);
    const body = JSON.stringify({ ...existing, enabled });

    const result = await this.request(
      'PUT',
      endpoint,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body,
    );

    if (result.status === 200 || result.status === 204) {
      return true;
    }

    const detail = result.body || 'Failed to update user';
    const error = new Error(detail);
    (error as any).status = result.status;
    throw error;
  }

  private async fetchAdminToken() {
    const { clientId, clientSecret } = this.config!;

    const result = await this.request(
      'POST',
      this.tokenUrl!,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    );

    if (result.status < 200 || result.status >= 300) {
      throw new Error(
        `Keycloak client credentials request failed (${result.status})`,
      );
    }

    return this.parseAccessToken(result.body);
  }

  private parseAccessToken(body: string) {
    const data = JSON.parse(body || '{}');
    if (!data.access_token) {
      throw new Error('Keycloak token response missing access_token');
    }

    return data.access_token as string;
  }

  private async fetchUserById(userId: string, token: string) {
    const { url, realm } = this.config!;
    const endpoint = new URL(`${url}/admin/realms/${realm}/users/${userId}`);
    const result = await this.request('GET', endpoint, {
      Authorization: `Bearer ${token}`,
    });

    if (result.status < 200 || result.status >= 300) {
      const detail = result.body || 'Failed to load user';
      const error = new Error(detail);
      (error as any).status = result.status;
      throw error;
    }

    return JSON.parse(result.body || '{}');
  }

  private request(
    method: string,
    url: URL,
    headers: Record<string, string>,
    body?: string,
  ) {
    return new Promise<{ status: number; body: string; headers: IncomingHttpHeaders }>(
      (resolve, reject) => {
        const transport = url.protocol === 'http:' ? http : https;
        const req = transport.request(
          url,
          { method, headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
            res.on('end', () => {
              resolve({
                status: res.statusCode || 0,
                body: Buffer.concat(chunks).toString('utf8'),
                headers: res.headers,
              });
            });
          },
        );

        req.on('error', reject);
        if (body) {
          req.write(body);
        }
        req.end();
      },
    );
  }
}
