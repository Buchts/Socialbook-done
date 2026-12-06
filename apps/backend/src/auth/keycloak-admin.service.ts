import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import type { IncomingHttpHeaders } from 'http';
import { isPublicUsername } from '../profiles/public-profile';

type KeycloakConfig = {
  url: string;
  realm: string;
  clientId: string;
  clientSecret: string;
};

export type PublicReader = { subject: string; username: string };

export const MAX_PUBLIC_READER_RESULTS = 20;
const MAX_PUBLIC_DIRECTORY_ENTRIES = 500;
const PUBLIC_PROVIDER_TIMEOUT_MS = 3000;
const MAX_PUBLIC_PROVIDER_RESPONSE_BYTES = 1024 * 1024;
const TEMPORARY_PROVIDER_STATUSES = new Set([408, 429, 503, 504]);

class ProviderResponseTooLargeError extends Error {}

function invalidProviderResponse() {
  return new BadGatewayException({
    statusCode: 502,
    code: 'IDENTITY_PROVIDER_INVALID_RESPONSE',
    message: 'The identity provider could not complete the request.',
  });
}

function unavailableProvider() {
  return new ServiceUnavailableException({
    statusCode: 503,
    code: 'IDENTITY_PROVIDER_UNAVAILABLE',
    message: 'The identity provider is temporarily unavailable.',
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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

  async lookupPublicReader(username: string): Promise<PublicReader | null> {
    const handle = username.toLowerCase();
    const readers = await this.loadPublicReaders();
    return readers.find((reader) => reader.username.toLowerCase() === handle) ?? null;
  }

  async lookupPublicReaderBySubject(subject: string): Promise<PublicReader | null> {
    const readers = await this.loadPublicReaders();
    return readers.find((reader) => reader.subject === subject) ?? null;
  }

  async searchPublicReaders(usernameQuery: string): Promise<PublicReader[]> {
    const term = usernameQuery.trim().toLowerCase();
    if (!term) return [];

    const readers = await this.loadPublicReaders();
    return readers
      .filter((reader) => reader.username.toLowerCase().includes(term))
      .slice(0, MAX_PUBLIC_READER_RESULTS);
  }

  private async loadPublicReaders(): Promise<PublicReader[]> {
    try {
      this.loadConfig();
    } catch {
      throw invalidProviderResponse();
    }

    const { url, realm, clientId, clientSecret } = this.config!;
    const signal = AbortSignal.timeout(PUBLIC_PROVIDER_TIMEOUT_MS);
    const token = await this.requestPublicProvider(
      'POST',
      this.tokenUrl!,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    );
    if (!isRecord(token) || typeof token.access_token !== 'string'
        || !/^[A-Za-z0-9._~+\/-]+=*$/.test(token.access_token)) {
      throw invalidProviderResponse();
    }

    // Keycloak 23 excludes linked service accounts on the unfiltered branch.
    // A broad search mixes private fields into candidate selection.
    const endpoint = new URL(`${url}/admin/realms/${realm}/users`);
    endpoint.searchParams.set('first', '0');
    endpoint.searchParams.set('max', String(MAX_PUBLIC_DIRECTORY_ENTRIES + 1));
    endpoint.searchParams.set('briefRepresentation', 'true');
    const users = await this.requestPublicProvider(
      'GET', endpoint, { Authorization: `Bearer ${token.access_token}` }, signal,
    );
    if (!Array.isArray(users)) throw invalidProviderResponse();
    if (users.length > MAX_PUBLIC_DIRECTORY_ENTRIES) throw unavailableProvider();

    const readers: PublicReader[] = [];
    const subjects = new Set<string>();
    const handles = new Set<string>();
    for (const user of users) {
      if (!isRecord(user) || typeof user.id !== 'string' || !user.id.trim()
          || typeof user.username !== 'string' || !user.username.trim()
          || typeof user.enabled !== 'boolean') {
        throw invalidProviderResponse();
      }

      // The unfiltered Keycloak query provides account classification for the
      // local store. Conceal federation records and any explicit service link.
      if (!user.enabled || user.serviceAccountClientId != null || user.federationLink != null
          || user.id.startsWith('f:') || !isPublicUsername(user.username)) {
        continue;
      }
      const handle = user.username.toLowerCase();
      if (subjects.has(user.id) || handles.has(handle)) throw invalidProviderResponse();
      subjects.add(user.id);
      handles.add(handle);
      readers.push({ subject: user.id, username: user.username });
    }
    return readers;
  }

  private async requestPublicProvider(
    method: string,
    endpoint: URL,
    headers: Record<string, string>,
    signal: AbortSignal,
    body?: string,
  ): Promise<unknown> {
    if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
      throw invalidProviderResponse();
    }
    let response: Awaited<ReturnType<KeycloakAdminService['request']>>;
    try {
      response = await this.request(method, endpoint, headers, body, signal);
    } catch (error) {
      if (error instanceof ProviderResponseTooLargeError) throw invalidProviderResponse();
      throw unavailableProvider();
    }
    if (TEMPORARY_PROVIDER_STATUSES.has(response.status)) throw unavailableProvider();
    if (response.status !== 200) throw invalidProviderResponse();
    try {
      return JSON.parse(response.body);
    } catch {
      throw invalidProviderResponse();
    }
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
    signal?: AbortSignal,
  ) {
    return new Promise<{ status: number; body: string; headers: IncomingHttpHeaders }>(
      (resolve, reject) => {
        const transport = url.protocol === 'http:' ? http : https;
        const req = transport.request(
          url,
          { method, headers, signal },
          (res) => {
            const chunks: Buffer[] = [];
            let bytes = 0;
            res.on('error', reject);
            res.on('data', (chunk: Buffer) => {
              bytes += chunk.length;
              if (signal && bytes > MAX_PUBLIC_PROVIDER_RESPONSE_BYTES) {
                res.destroy(new ProviderResponseTooLargeError());
                return;
              }
              chunks.push(chunk);
            });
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
