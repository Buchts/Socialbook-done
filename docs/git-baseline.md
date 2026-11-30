# Socialbook — Git Baseline

## Repository

- Repository: https://github.com/Buchts/Socialbook-done
- Original branch: main
- Starting commit: f3a19fa3190e321019f72f8cb698bb3c8c71acba
- Baseline branch: baseline/local-setup
- Verification date: 2026-11-30

## Development environment

- Node.js: v20.20.2
- npm: 10.8.2
- Backend: NestJS / TypeScript
- Frontend: React / Vite

## Reviewed local modifications

| File | Purpose | Decision |
|---|---|---|
| keycloak-admin.service.ts | HTTP support for local Keycloak | Retain provisionally |
| keycloak-auth.service.ts | HTTP support for local authentication | Retain provisionally |
| queue.service.ts | Prevent logging RabbitMQ connection credentials | Retain |
| vite.config.js | Local development API routing | Retain |

## Dependency management

The backend and frontend maintain separate package manifests and lockfiles.

Both application lockfiles passed npm ci dry-run validation and actual clean installations.

The empty root package-lock.json is excluded because there is no corresponding root package.json.

## Verification results

Verification was performed in an isolated temporary directory using the starting commit, local modifications and application lockfiles.

| Verification | Result |
|---|---|
| Backend npm ci | Passed |
| Backend TypeScript build | Passed |
| Frontend npm ci | Passed |
| Frontend Vite production build | Passed |

## Outstanding implementation tasks

- Restrict HTTP Keycloak connections to explicit local development configurations.
- Enforce strict TLS for deployed communications in accordance with REQ23.
- Move feed routing to Social when its implementation is ready.
- Move shelf routing to Booklists when its implementation is ready.
- Investigate the prom-client dependency deprecation.
- Implement automated backend testing and coverage measurement.
- Update CI and Docker builds to use verified lockfiles and npm ci.

## Team agreement

Team review and adoption of this baseline: Pending confirmation.

This baseline establishes reproducible application builds. It does not certify functional correctness, security compliance or completion of REQ1–REQ27.
