# SocialBook

A reading community: book reviews and comments, a personal shelf and recommendations, public/private booklists, follows and notifications. Built for M7011E *Design of Dynamic Web Systems* as five NestJS microservices with a React frontend, MongoDB, RabbitMQ and Keycloak, deployed to Kubernetes with Helm and Argo CD.

**Course report:** kept in a separate private repository (`Socialbook-Report`) shared with the team and the instructors. It covers architecture, CI/CD, security, monitoring, the database schema and the REQ1–27 checklist.

## Services

| Service | Responsibility | Entry point |
| --- | --- | --- |
| reviews | feed, shelf, recommendations, reviews, comments | `apps/backend/src/apps/reviews` |
| users | signup, profiles, search, moderation | `apps/backend/src/apps/users` |
| social | follows | `apps/backend/src/apps/social` |
| booklists | booklists and items | `apps/backend/src/apps/booklists` |
| notifications | inbox (RabbitMQ consumer) | `apps/backend/src/apps/notifications` |
| frontend | React SPA + Nginx | `apps/frontend` |

## Run locally

Requires Docker with the Compose plugin and Node.js 20+.

```bash
docker compose up --build --wait --wait-timeout 240
node scripts/smoke-compose.mjs
```

Open <http://localhost:5173>, create an account and sign in with Keycloak (admin console: <http://localhost:8081>, `local-admin` / `local-dev-keycloak`; local only).

Backend only: `cd apps/backend && npm ci && npm run build && npm test`. Frontend build: `cd apps/frontend && npm ci && npm run build`.

## Repository layout

```
apps/backend    NestJS monorepo: one codebase, five service entry points, Jest tests
apps/frontend   React + Vite SPA, Nginx config, runtime Keycloak config
deploy/         Helm charts (backend, frontend, data, keycloak, ingress, prometheus,
                grafana, transport-security) and Argo CD applications
docs/           Detailed reference documentation
load-testing/   k6 load test
scripts/        Compose smoke test
```

## Documentation

- [Architecture](docs/architecture.md) · [Keycloak and authentication](docs/keycloak.md) · [API contracts](docs/api.md)
- [Database](docs/database.md) · [Performance](docs/performance.md) · [Deployment and certificates](docs/deployment.md) · [Hetzner evidence](docs/hetzner.md)
- [Security, privacy and ethics](docs/privacy.md) · [Proposal](docs/proposal.md)
