import * as http from 'http';
import * as https from 'https';
import type { IncomingHttpHeaders } from 'http';

export type KeycloakHttpResponse = {
  status: number;
  body: string;
  headers: IncomingHttpHeaders;
};

/** Error raised when Keycloak answers with a non-2xx status. */
export class KeycloakRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'KeycloakRequestError';
  }
}

export function isSuccess(response: KeycloakHttpResponse) {
  return response.status >= 200 && response.status < 300;
}

/** Minimal HTTP client for Keycloak's token and admin endpoints (5 s timeout). */
export function keycloakRequest(
  method: string,
  url: URL,
  headers: Record<string, string>,
  body?: string,
): Promise<KeycloakHttpResponse> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'http:' ? http : https;
    const req = client.request(url, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          body: Buffer.concat(chunks).toString('utf8'),
          headers: res.headers,
        });
      });
    });

    req.setTimeout(5000, () => req.destroy(new Error('Keycloak request timed out')));
    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}
