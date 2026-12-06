import type { Request, Response } from 'express';

/** Cookies are scoped to the login routes only and never readable from JS. */
export const AUTH_COOKIE_PATH = '/api/login';
/** PKCE state + verifier while the user is at GitHub (10 minutes). */
export const OAUTH_STATE_COOKIE = 'sb_oauth';
/** One-time hand-off of the new session to the app after the callback (60 s). */
export const HANDOFF_COOKIE = 'sb_handoff';

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function setAuthCookie(res: Response, name: string, value: string, maxAgeSeconds: number, secure: boolean) {
  res.cookie(name, value, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: AUTH_COOKIE_PATH,
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearAuthCookie(res: Response, name: string, secure: boolean) {
  res.clearCookie(name, { httpOnly: true, secure, sameSite: 'lax', path: AUTH_COOKIE_PATH });
}

/**
 * Public origin of the web app, used for OAuth redirect URIs. APP_URL wins;
 * otherwise it is derived from the proxy headers set by the ingress.
 */
export function appOrigin(req: Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)?.split(',')[0].trim();
  const proto = first(req.headers['x-forwarded-proto']) || (req.secure ? 'https' : 'http');
  const host = first(req.headers['x-forwarded-host']) || req.headers.host;
  return `${proto}://${host}`;
}
