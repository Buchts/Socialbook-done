# M7011E requirement evidence

| Requirement | Evidence in SocialBook Done | Verification |
| --- | --- | --- |
| 1 | [SocialBook proposal](proposal.md) | Instructor approval record pending |
| 2 | Per-reader shelf and genre recommendations, plus inbox polling | Backend tests and Compose demo |
| 3 | React frontend | Vite build and Compose demo |
| 4 | Five NestJS entry points under apps/backend/src/apps | TypeScript build and HTTP tests |
| 5 | Jest instruments backend source with a 50% minimum for lines, statements, branches and functions | CI backend job and local test output |
| 6 | [CI](../.github/workflows/ci.yml) and [Argo CD](../deploy/argocd) | Argo CD synced the [Hetzner rollout](hetzner.md). GitHub Actions run evidence pending |
| 7 | Five APIs covered by HTTP failure tests in http-failures.spec.ts | Local Jest and CI |
| 8 | MongoDB service data and PostgreSQL identity store | [Database design](database.md) |
| 9 | Logical ownership, references and indexes | [Database design](database.md) and Mongoose schemas |
| 10 | Both Dockerfiles and [Compose stack](../compose.yaml) | Compose validation and successful container builds on Hetzner |
| 11 | Five logical APIs with unique images, Deployments and Pods | [Running image IDs](hetzner.md#separate-microservice-containers) |
| 12 | Helm for app, identity database, MongoDB, RabbitMQ and monitoring | Helm lint and verified [Hetzner rollout](hetzner.md) |
| 13 | Prometheus metrics, scrape discovery and alerts plus a Grafana dashboard | All five production scrape targets up and Grafana health verified |
| 14 | Resource routes, bounded feed and status codes | HTTP tests and [API documentation](api.md) |
| 15 | Outbox inside the comment, confirmed AMQP publish and idempotent recipient workflow | Automated tests and staging broker restart on Hetzner |
| 16 | Per-service OpenAPI and versioned event schemas | [HTTP and event contracts](api.md) |
| 17 | Context, containers, and delivery lifecycle | [C4 architecture](architecture.md) |
| 18 | Feed comparison and concurrent local HTTP measurements | [Performance report](performance.md) |
| 19 | k6 cluster script and local Node load generator | [Reproduction commands](performance.md) |
| 20 | Keycloak OIDC PKCE and JWT issuer and audience verification | Signed-token HTTP tests and Hetzner staging signup/sign-in |
| 21 | Admin role plus ownership and visibility checks | HTTP tests and [privacy controls](privacy.md) |
| 22 | Mongo injection controls, typed DTOs and React text rendering | [Security notes](privacy.md) |
| 23 | ACME ingress configuration for frontend, APIs and Keycloak | Public HTTPS verified. Internal mTLS rollout pending |
| 24 | Certificate provisioning, renewal and validation runbook | [Deployment operations](deployment.md) |
| 25 | Data responsibilities, retention considerations and user-rights gaps | [Privacy](privacy.md) |
| 26 | Age minimization, scoped email, list visibility and minimal event payload | [Privacy](privacy.md) |
| 27 | Sensitive reading interests, public visibility, ranking and moderation risks | [Ethical analysis](privacy.md#ethical-analysis) |
