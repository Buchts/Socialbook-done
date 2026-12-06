import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { applyCommonAppMiddleware } from '../apps/app-bootstrap';
import { UsersController } from '../apps/users/users.controller';
import { KeycloakAdminService } from '../auth/keycloak-admin.service';
import { KeycloakAuthService } from '../auth/keycloak-auth.service';
import { ProfilesService } from '../profiles/profiles.service';

const cookieValue = (response: Response, name: string) => {
  const header = response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));
  return header ? decodeURIComponent(header.split(';')[0].slice(name.length + 1)) : undefined;
};

describe('Backend sign-in flows', () => {
  let app: INestApplication;
  let base: string;
  let auth: KeycloakAuthService;
  let keycloak: jest.SpyInstance;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    process.env.KEYCLOAK_URL = 'https://keycloak.example';
    process.env.KEYCLOAK_REALM = 'socialbook';
    process.env.KEYCLOAK_PUBLIC_CLIENT_ID = 'socialbook';
    process.env.APP_URL = 'https://app.example';
    process.env.ENABLE_PASSWORD_LOGIN = 'true';
    process.env.ENABLE_GITHUB_LOGIN = 'true';

    auth = new KeycloakAuthService();
    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: KeycloakAuthService, useValue: auth },
        { provide: KeycloakAdminService, useValue: {} },
        { provide: ProfilesService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    applyCommonAppMiddleware(app, { title: 'Test', description: 'Login tests', path: 'docs' }, 'test');
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api`;
  });

  beforeEach(() => {
    keycloak = jest.spyOn(auth as any, 'request');
  });

  afterEach(() => {
    keycloak.mockReset();
  });

  afterAll(async () => {
    await app?.close();
    process.env = savedEnv;
  });

  it('lists the enabled sign-in providers', async () => {
    const response = await fetch(`${base}/login/providers`);
    expect(await response.json()).toEqual({ password: true, github: true });
  });

  it('refreshes a session', async () => {
    keycloak.mockResolvedValue({ status: 200, body: '{"access_token":"a2","refresh_token":"r2"}', headers: {} });
    const response = await fetch(`${base}/login/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'r1' }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ access_token: 'a2', refresh_token: 'r2' });
    expect(keycloak.mock.calls[0][3]).toContain('grant_type=refresh_token');
  });

  it('maps an expired refresh token to 401', async () => {
    keycloak.mockResolvedValue({ status: 400, body: '{"error":"invalid_grant"}', headers: {} });
    const response = await fetch(`${base}/login/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'expired' }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Session expired' });
  });

  it('logs out even when Keycloak has already ended the session', async () => {
    keycloak.mockResolvedValue({ status: 400, body: 'invalid', headers: {} });
    const response = await fetch(`${base}/login/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'r1' }),
    });
    expect(response.status).toBe(200);
  });

  it('completes GitHub sign-in through Keycloak without exposing tokens in URLs', async () => {
    const start = await fetch(`${base}/login/github`, { redirect: 'manual' });
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location')!);
    expect(authorize.origin + authorize.pathname).toBe(
      'https://keycloak.example/realms/socialbook/protocol/openid-connect/auth',
    );
    expect(authorize.searchParams.get('kc_idp_hint')).toBe('github');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toBe('https://app.example/api/login/github/callback');

    const oauthCookie = cookieValue(start, 'sb_oauth')!;
    const state = authorize.searchParams.get('state')!;
    expect(oauthCookie.startsWith(`${state}.`)).toBe(true);

    keycloak.mockResolvedValueOnce({
      status: 200,
      body: '{"access_token":"a1","refresh_token":"r1"}',
      headers: {},
    });
    const callback = await fetch(`${base}/login/github/callback?code=abc&state=${state}`, {
      redirect: 'manual',
      headers: { cookie: `sb_oauth=${encodeURIComponent(oauthCookie)}` },
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('https://app.example/dashboard?login=github');
    expect(callback.headers.get('location')).not.toContain('r1');
    const exchange = keycloak.mock.calls[0][3] as string;
    expect(exchange).toContain('grant_type=authorization_code');
    expect(exchange).toContain(`code_verifier=${oauthCookie.split('.')[1]}`);

    const handoff = cookieValue(callback, 'sb_handoff');
    expect(handoff).toBe('r1');

    keycloak.mockResolvedValueOnce({
      status: 200,
      body: '{"access_token":"a2","refresh_token":"r2"}',
      headers: {},
    });
    const session = await fetch(`${base}/login/github/session`, {
      method: 'POST',
      headers: { cookie: `sb_handoff=${handoff}` },
    });
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ access_token: 'a2', refresh_token: 'r2' });
  });

  it('rejects a GitHub callback whose state does not match', async () => {
    const callback = await fetch(`${base}/login/github/callback?code=abc&state=forged`, {
      redirect: 'manual',
      headers: { cookie: 'sb_oauth=expected.verifier' },
    });
    expect(callback.headers.get('location')).toBe('https://app.example/?login_error=invalid_state');
    expect(keycloak).not.toHaveBeenCalled();
  });

  it('refuses a session hand-off without the callback cookie', async () => {
    const response = await fetch(`${base}/login/github/session`, { method: 'POST' });
    expect(response.status).toBe(401);
  });
});
