# Keycloak and authentication

SocialBook delegates identity to Keycloak: it is the password store and security manager. The browser never talks to Keycloak directly. The web app's own sign-in and sign-up screens call the users service, which talks to Keycloak on the server side (password grant, GitHub through Keycloak identity brokering, refresh, logout, and account creation through the Admin API). Every API verifies the resulting access token itself.

## Realm model

| Item | Value (default) | Purpose |
| --- | --- | --- |
| Realm | `socialbook` | All SocialBook users and clients |
| Public client | `socialbook` | Used by the users service on behalf of the web app. **Direct Access Grants on** (in-app username/password sign-in). Standard flow + S256 PKCE with redirect URI `<app origin>/*` (covers `/api/login/github/callback`). |
| Identity provider | `github` (optional) | GitHub sign-in. Enable with `ENABLE_GITHUB_LOGIN=true` on the users service; the alias can be changed with `KEYCLOAK_GITHUB_IDP_ALIAS`. |
| Audience mapper | `socialbook` in `aud` of access tokens | The APIs require this audience |
| Confidential client | `socialbook-admin` | Service account used by the users service. Realm-management roles: `manage-users`, `view-users`, `query-users`. |
| Realm role | `admin` | Moderation endpoints (`/api/admin/*`) and the admin view in the SPA |

Sources of truth:

- Local: [`deploy/local/socialbook-realm.json`](../deploy/local/socialbook-realm.json), imported by compose (dev-only secrets, HTTP).
- Kubernetes: [`deploy/keycloak/templates/realm-configmap.yaml`](../deploy/keycloak/templates/realm-configmap.yaml), rendered from `realmImport` in [`deploy/keycloak/values.yaml`](../deploy/keycloak/values.yaml). It is imported with `--import-realm` **only when the realm does not exist**, so an existing realm is never overwritten. Changes to a live realm are made in the admin console (or by deleting and re-importing in a disposable environment).

## Login and token refresh

All sign-in goes through the users service under `/api/login`; Keycloak's own login page is never shown.

```mermaid
sequenceDiagram
  participant B as Browser (SPA)
  participant U as Users service
  participant K as Keycloak
  participant G as GitHub
  alt username and password
    B->>U: POST /api/login {username, password}
    U->>K: password grant
  else GitHub
    B->>U: GET /api/login/github
    U-->>B: 302 to Keycloak (kc_idp_hint=github, PKCE S256), state+verifier in httpOnly cookie
    B->>K: authorize
    K-->>B: 302 to GitHub (Keycloak page skipped)
    B->>G: sign in
    G-->>K: callback
    K-->>B: 302 to /api/login/github/callback?code
    B->>U: callback (state checked against cookie)
    U->>K: code + code_verifier
    U-->>B: 302 to /dashboard?login=github, refresh token in a 60 s httpOnly hand-off cookie
    B->>U: POST /api/login/github/session (cookie)
    U->>K: refresh grant
  end
  U-->>B: access token (aud=socialbook) + refresh token
  B->>U: POST /api/login/refresh (before expiry)
  B->>U: POST /api/login/logout (ends the Keycloak session)
```

| Endpoint | Purpose |
| --- | --- |
| `GET /api/login/providers` | Which sign-in options the UI offers (`{ password, github }`) |
| `POST /api/login` | Username/password sign-in (`ENABLE_PASSWORD_LOGIN=true`) |
| `GET /api/login/github`, `GET /api/login/github/callback`, `POST /api/login/github/session` | GitHub sign-in (`ENABLE_GITHUB_LOGIN=true`) |
| `POST /api/login/refresh` | New tokens from a refresh token |
| `POST /api/login/logout` | Revokes the Keycloak session |
| `POST /api/signup` | Creates the account in Keycloak (Admin API) |

Tokens never appear in URLs. The OAuth cookies are httpOnly, `SameSite=Lax` and scoped to `/api/login`. The SPA keeps the session in `sessionStorage` and refreshes it a minute before the access token expires ([`apps/frontend/src/lib/session.js`](../apps/frontend/src/lib/session.js)). The admin view is shown for the realm role `admin`, the same rule the backend's `RolesGuard` applies.

## Token validation in the APIs

[`KeycloakAuthGuard`](../apps/backend/src/auth/keycloak.guard.ts) accepts a request only if the bearer token:

1. is signed by a key from `${KEYCLOAK_BACKCHANNEL_URL or KEYCLOAK_URL}/realms/<realm>/protocol/openid-connect/certs`,
2. has `iss` equal to `${KEYCLOAK_URL}/realms/<realm>`,
3. has `KEYCLOAK_AUDIENCE` in `aud`,
4. has `typ: Bearer` (ID and refresh tokens are rejected),
5. is not expired.

The verified payload becomes `request.user`; the caller's username is `preferred_username` ([`auth/current-user.ts`](../apps/backend/src/auth/current-user.ts)).

### Public issuer vs backchannel

The issuer in a token is the **browser-facing** Keycloak URL. Inside Docker or Kubernetes the APIs may not be able to reach that URL efficiently, so they can talk to Keycloak over an internal address instead:

| Setting | Compose | Kubernetes (Argo `deploy/argocd/apps.yaml`) |
| --- | --- | --- |
| `KEYCLOAK_URL` (issuer) | `http://localhost:8081` | `https://keycloak.<domain>` |
| `KEYCLOAK_BACKCHANNEL_URL` (JWKS, token, admin) | `http://keycloak:8080` | `http://keycloak.keycloak.svc.cluster.local` |

This works because Keycloak is started with a fixed full `--hostname` URL, so it always issues the public issuer regardless of the address a request came in on.

## Configuration reference

### APIs (all five services)

| Variable | Required | Meaning |
| --- | --- | --- |
| `KEYCLOAK_URL` | yes | Public Keycloak base URL (issuer) |
| `KEYCLOAK_REALM` | yes | Realm name. No default: a missing value fails at startup. |
| `KEYCLOAK_AUDIENCE` | yes* | Required `aud`. *Defaults to `KEYCLOAK_PUBLIC_CLIENT_ID`. |
| `KEYCLOAK_PUBLIC_CLIENT_ID` | recommended | SPA client ID; used for client roles and the dev password login |
| `KEYCLOAK_BACKCHANNEL_URL` | no | Internal Keycloak base URL |

Services validate this configuration at startup and refuse to start if it is incomplete.

### Users service only

| Variable | Meaning |
| --- | --- |
| `KEYCLOAK_ADMIN_CLIENT_ID` | Service-account client, `socialbook-admin` |
| `KEYCLOAK_ADMIN_CLIENT_SECRET` | Its secret (Secret `socialbook-users` in k8s). The service-account token is cached until shortly before expiry. |
| `ENABLE_PASSWORD_LOGIN` | `true` enables `POST /api/login` (password grant), used by the in-app sign-in form. Requires Direct Access Grants on the client. On by default in `deploy/backend/values/users.yaml`. |
| `ENABLE_GITHUB_LOGIN` | `true` enables the in-app "Continue with GitHub" button and `/api/login/github*`. Requires a GitHub identity provider in the realm. |
| `KEYCLOAK_GITHUB_IDP_ALIAS` | Alias of that identity provider (default `github`) |
| `APP_URL` | Public app origin for the GitHub redirect URI, e.g. `https://socialbook.example`. Without it the origin comes from `X-Forwarded-Proto`/`Host`. |

### Frontend

No Keycloak settings. The SPA only needs the API base (`VITE_API_BASE`, default `/api`). The frontend chart still renders `runtime-config.js`, but the app no longer loads it.

## Environments

| Environment | Keycloak | Realm | Notes |
| --- | --- | --- | --- |
| Compose | 26.2.5, `start-dev`, embedded DB | `socialbook` (imported) | Dev secrets, HTTP, password login enabled |
| Kubernetes (`deploy/argocd/apps.yaml`) | 26.2.5, PostgreSQL | `socialbook` (imported if missing) | Needs Secret `socialbook-admin-client` in namespace `keycloak` (see [deployment](deployment.md)) |
| Hetzner (`deploy/argocd/hetzner`) | external, `keycloak.204-168-223-99.nip.io` | **`Userenter`** | Overrides `KEYCLOAK_REALM`/`VITE_KEYCLOAK_REALM`. That realm must provide the `socialbook` client with the `socialbook` audience mapper, a `socialbook-admin` service account and the `admin` role, configured by hand. The intended long-term state is to use the standard `socialbook` realm and drop the override. |

## Upgrading Keycloak

The Kubernetes chart now runs Keycloak **26.2.5** (previously 23.0) to match compose. Changes in the chart: `KC_BOOTSTRAP_ADMIN_*` replaces `KEYCLOAK_ADMIN*`, `--proxy-headers=xforwarded` replaces `--proxy=edge`, `--hostname` is a full URL, health and metrics are served on management port 9000.

Keycloak migrates its database schema forward on first start and cannot be downgraded. **Back up the Keycloak PostgreSQL database before syncing this change.**

```bash
kubectl -n keycloak exec statefulset/postgres-statefulset -- pg_dump -U keycloak keycloak > keycloak-backup.sql
```


## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| API fails at startup with `Keycloak is not configured` | `KEYCLOAK_URL` / `KEYCLOAK_REALM` missing |
| Every request 401 `Invalid or expired token` | Issuer mismatch (`KEYCLOAK_URL` differs from the URL the browser used), wrong realm, missing audience mapper, or JWKS unreachable via the backchannel |
| 401 `Access token required` | The client sent an ID token instead of the access token |
| Signup returns 502 | Service-account secret wrong or roles missing (see users-service logs) |
| Admin view visible but admin calls 403 | Should no longer happen: UI and API both require `admin` |
| Sign-in says "Password sign-in is not enabled" | `ENABLE_PASSWORD_LOGIN` is not `true` on the users service |
| Sign-in fails with "Incorrect username or password" for a valid user | Direct Access Grants disabled on the `socialbook` client, or the user has required actions pending (e.g. verify email) |
| GitHub returns to sign-in with "link expired" | The `sb_oauth` cookie was lost: `APP_URL` origin differs from the URL in the browser, or the flow took longer than 10 minutes |
| GitHub sign-in fails with Keycloak "Invalid redirect uri" | `<app origin>/*` is missing from the `socialbook` client's redirect URIs |
