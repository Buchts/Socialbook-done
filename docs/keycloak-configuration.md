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
- Direct access grants: temporarily enabled until Phase 3.3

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

## Identity contract

- Stable user identifier: JWT sub
- Expected signing algorithm: RS256
- Expected API audience: socialbook-api
- Application authorization: realm roles

## Security

Credentials and tokens must never be committed to Git.
Local HTTP is permitted for development only.
Deployed communications must follow the strict TLS policy.

## Outstanding work

- Strict JWT validation
- Remove password-grant authentication
- Automated negative authentication tests
- Automated realm provisioning
- Production TLS and deployment verification
