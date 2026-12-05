# Keycloak configuration

## Local development

- Keycloak version: 23.0
- Base URL: http://127.0.0.1:8081
- Realm: Userenter
- Frontend client: socialbook
- API audience: socialbook-api
- Expected issuer: http://127.0.0.1:8081/realms/Userenter

## Frontend client

- Client authentication: disabled
- Authorization: disabled
- Standard flow: enabled
- Implicit flow: disabled
- PKCE: S256
- Direct access grants: disabled
- Service accounts: disabled

Local redirect URIs:
- http://127.0.0.1:5173/*

Local post-logout redirect URIs:
- http://127.0.0.1:5173/*

Local web origins:
- http://127.0.0.1:5173

## Audience mapper

Configure an Audience mapper in the socialbook dedicated client scope.

- Name: socialbook-api-audience
- Included custom audience: socialbook-api
- Add to access token: enabled
- Add to ID token: disabled

## Realm roles

- user: regular application user
- admin: explicitly authorized administrator

The admin role must not be assigned by default.

Newly registered users inherit the user realm role through
the default-roles-userenter composite role.

Self-registration is handled by Keycloak.
Mandatory age collection has been removed in accordance
with the architecture's data-minimization policy.

Newly registered users inherit the user realm role through
the default-roles-userenter composite role.

Self-registration is handled by Keycloak.
Mandatory age collection has been removed in accordance
with the architecture's data-minimization policy.

## Administrative client

- Client ID: socialbook-admin
- Client authentication: enabled
- Service accounts: enabled
- Standard flow: disabled
- Implicit flow: disabled
- Direct access grants: disabled
- Authentication method: client credentials

The Users service requires KEYCLOAK_ADMIN_CLIENT_ID and
KEYCLOAK_ADMIN_CLIENT_SECRET.

Secrets must be supplied through local ignored environment
files or Kubernetes Secrets, never committed to Git.

Administrative password fallback is not supported.
Service-account authentication and user lookup have been
verified against the local Keycloak instance.

## Authentication flow

The React frontend uses the Keycloak JavaScript adapter
with OIDC authorization code flow and PKCE S256.

Login, registration and logout are handled by Keycloak.
Access tokens are maintained in memory and refreshed
before authenticated API requests.

The legacy /api/login and /api/signup endpoints and
their corresponding proxy routes have been removed.

Backend services validate JWT signatures using Keycloak
JWKS, enforce RS256, issuer, audience, required claims,
token type and authorized party, and reject invalid tokens.

## Administrative client

- Client ID: socialbook-admin
- Client authentication: enabled
- Service accounts: enabled
- Standard flow: disabled
- Implicit flow: disabled
- Direct access grants: disabled
- Authentication method: client credentials

The Users service requires KEYCLOAK_ADMIN_CLIENT_ID and
KEYCLOAK_ADMIN_CLIENT_SECRET.

Secrets must be supplied through local ignored environment
files or Kubernetes Secrets, never committed to Git.

Administrative password fallback is not supported.
Service-account authentication and user lookup have been
verified against the local Keycloak instance.

## Authentication flow

The React frontend uses the Keycloak JavaScript adapter
with OIDC authorization code flow and PKCE S256.

Login, registration and logout are handled by Keycloak.
Access tokens are maintained in memory and refreshed
before authenticated API requests.

The legacy /api/login and /api/signup endpoints and
their corresponding proxy routes have been removed.

Backend services validate JWT signatures using Keycloak
JWKS, enforce RS256, issuer, audience, required claims,
token type and authorized party, and reject invalid tokens.

## Identity contract

- Stable user identifier: JWT sub
- Expected signing algorithm: RS256
- Expected API audience: socialbook-api
- Application authorization: realm roles

## Security

Credentials and tokens must never be committed to Git.
Local HTTP is permitted for development only.
Deployed communications must follow the strict TLS policy.

## Verification evidence

- Backend build: passed
- Frontend build: passed
- Backend test suites: 13 passed
- Backend tests: 289 passed, 0 failed, 9 TODO
- Statement coverage: 73.35%
- Branch coverage: 69.06%
- Function coverage: 76.47%
- Line coverage: 74.14%
- JWT guard coverage: 100%
- Administrative authentication tests: 9 passed
- Legacy login endpoint: HTTP 404
- Legacy signup endpoint: HTTP 404
- Ingress Helm lint and template rendering: passed

## Verification evidence

- Backend build: passed
- Frontend build: passed
- Backend test suites: 13 passed
- Backend tests: 289 passed, 0 failed, 9 TODO
- Statement coverage: 73.35%
- Branch coverage: 69.06%
- Function coverage: 76.47%
- Line coverage: 74.14%
- JWT guard coverage: 100%
- Administrative authentication tests: 9 passed
- Legacy login endpoint: HTTP 404
- Legacy signup endpoint: HTTP 404
- Ingress Helm lint and template rendering: passed

## Outstanding work

- Strict realm-role authorization and resource ownership
- Stable subject identifiers throughout application data
- Administrative write-permission verification
- Two-account authorization and isolation tests
- Automated realm provisioning
- Production TLS and deployment verification
