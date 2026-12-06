# Keycloak and authentication

SocialBook delegates identity to Keycloak. The browser signs in with OpenID Connect (Authorization Code + PKCE) through `keycloak-js`; every API verifies the resulting access token itself. The users service additionally manages accounts through the Keycloak Admin API with a service account.

## Realm model

| Item | Value (default) | Purpose |
| --- | --- | --- |
| Realm | `socialbook` | All SocialBook users and clients |
| Public client | `socialbook` | The SPA. Standard flow + S256 PKCE, redirect URI `<app origin>/*`, web origin `<app origin>`. Direct Access Grants **off** in production (on locally for the smoke test). |
| Audience mapper | `socialbook` in `aud` of access tokens | The APIs require this audience |
| Confidential client | `socialbook-admin` | Service account used by the users service. Realm-management roles: `manage-users`, `view-users`, `query-users`. |
| Realm role | `admin` | Moderation endpoints (`/api/admin/*`) and the admin view in the SPA |

Sources of truth:

- Local: [`deploy/local/socialbook-realm.json`](../deploy/local/socialbook-realm.json), imported by compose (dev-only secrets, HTTP).
- Kubernetes: [`deploy/keycloak/templates/realm-configmap.yaml`](../deploy/keycloak/templates/realm-configmap.yaml), rendered from `realmImport` in [`deploy/keycloak/values.yaml`](../deploy/keycloak/values.yaml). It is imported with `--import-realm` **only when the realm does not exist**, so an existing realm is never overwritten. Changes to a live realm are made in the admin console (or by deleting and re-importing in a disposable environment).

## Login and token refresh

```mermaid
sequenceDiagram
  participant B as Browser (SPA)
  participant K as Keycloak
  participant A as API
  B->>K: check-sso (hidden iframe: /silent-check-sso.html)
  alt no session
    B->>K: login redirect (code_challenge S256)
    K-->>B: redirect back with code
    B->>K: code + code_verifier
  end
  K-->>B: access token (aud=socialbook, typ=Bearer) + refresh token
  B->>A: Authorization: Bearer <access token>
  loop every 60 s and on expiry
    B->>K: refresh if < 70 s validity left
  end
```

Implementation: [`apps/frontend/src/auth/useKeycloakAuth.js`](../apps/frontend/src/auth/useKeycloakAuth.js). `keycloak-js` is initialised once per page (safe under React StrictMode). The admin view is shown for realm role `admin` (or the same role on the `socialbook` client), the exact rule the backend's `RolesGuard` applies.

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
| `ENABLE_PASSWORD_LOGIN` | `true` enables `POST /api/login` (password grant). Local/testing only; also requires Direct Access Grants on the client. |

### Frontend

`window.socialbookConfig = { keycloakUrl, keycloakRealm, keycloakClientId }` from `runtime-config.js` (generated from `env.VITE_KEYCLOAK_*` in [`deploy/frontend/values.yaml`](../deploy/frontend/values.yaml)), falling back to build-time `VITE_KEYCLOAK_*`, then to `socialbook`/`socialbook`.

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

The frontend uses `keycloak-js` 23, which works against a 26 server; upgrade it together with the next frontend dependency update.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| API fails at startup with `Keycloak is not configured` | `KEYCLOAK_URL` / `KEYCLOAK_REALM` missing |
| Every request 401 `Invalid or expired token` | Issuer mismatch (`KEYCLOAK_URL` differs from the URL the browser used), wrong realm, missing audience mapper, or JWKS unreachable via the backchannel |
| 401 `Access token required` | The client sent an ID token instead of the access token |
| Signup returns 502 | Service-account secret wrong or roles missing (see users-service logs) |
| Admin view visible but admin calls 403 | Should no longer happen: UI and API both require `admin` |
| Login loops back to sign-in | Redirect URI / web origin on the `socialbook` client does not match the app origin |
