# SocialBook architecture

SocialBook is a reading community: reviews and comments, shelves and recommendations, booklists, follows and notifications. This page is the map of the system. Details live in [API contracts](api.md), [Keycloak and authentication](keycloak.md), [database ownership](database.md) and [deployment](deployment.md).

## At a glance

| Concern | Choice |
| --- | --- |
| Frontend | React 18 + Vite single-page app, served by Nginx (`apps/frontend`) |
| Backend | One NestJS 10 codebase (`apps/backend`) built into **five services**, one per bounded context |
| Identity | Keycloak (OIDC, Authorization Code + PKCE), PostgreSQL-backed in Kubernetes |
| Data | MongoDB, one logical database per service |
| Messaging | RabbitMQ topic exchange `socialbook.events`, outbox relay, idempotent consumer, dead-letter queue |
| Delivery | Docker images per service, Helm charts, Argo CD (GitOps), Traefik ingress, cert-manager |
| Observability | Prometheus scrapes `/metrics` on every API, Grafana dashboards |

## Services

All five services share bootstrap code (`src/apps/app-bootstrap.ts`: `/api` prefix, validation, Mongo-operator sanitising, CORS, Prometheus metrics, Swagger) and listen on port 5000. A container runs one of them, selected by `APP_ENTRY` (for example `dist/apps/reviews/main.js`).

| Service | Entry module | Owns | Mongo DB | Publishes | Calls |
| --- | --- | --- | --- | --- | --- |
| **reviews** | `src/apps/reviews` | feed, shelf, recommendations, reviews, books, comments, import requests | `reviews` | `review.created`, `review.commented` (outbox), `import.requested` | — |
| **users** | `src/apps/users` | signup, profiles, user search, moderation | `users` (profiles) | — | Keycloak Admin API (service account) |
| **social** | `src/apps/social` | follows | `social` | — | booklists (internal) |
| **booklists** | `src/apps/booklists` | booklists and items, visibility | `booklists` | `booklist.updated` | social (internal) |
| **notifications** | `src/apps/notifications` | inbox | `notifications` | — | consumes `review.commented`, `booklist.updated` |

### Code layout (`apps/backend/src`)

```
apps/<service>/      Nest module, controller and main.ts per deployable service
app-bootstrap.ts     shared HTTP setup (validation, metrics, Swagger, startup config checks)
auth/                Keycloak: config, JWT guard, roles guard, admin + login clients,
                     internal service-to-service guard
reviews/ comments/ profiles/ friends/ booklists/ notifications/
                     domain modules: Mongoose schema + service per aggregate
queue/               RabbitMQ publisher/consumer with schema validation
schema/              JSON-schema validator for events (../schemas)
```

Domain modules hold the logic; the `apps/*` modules only compose the controllers and providers each service needs. A service never opens another service's database: it uses an HTTP call or an event.

## C4 system context

```mermaid
flowchart LR
  Reader[Reader] --> App[SocialBook]
  Moderator[Moderator] --> App
  App --> IdP[Keycloak identity provider]
  Team[Course team] --> Git[GitHub]
  Git --> Cluster[Kubernetes and Argo CD]
  Cluster --> App
```

## C4 containers

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| I[Ingress]
  B -->|OIDC + PKCE| K[Keycloak]
  K --> P[(PostgreSQL)]
  I --> F[React and Nginx]
  I --> R[Reviews API]
  I --> U[Users API]
  I --> S[Social API]
  I --> L[Booklists API]
  I --> N[Notifications API]
  U -->|Service account| K
  R & U & S & L & N -.->|JWKS| K
  S -->|Internal key: public lists| L
  L -->|Internal key: followers| S
  R -->|Outbox relay, confirmed publish| Q[RabbitMQ]
  L -->|Booklist events| Q
  Q --> N
  R --> A[(Reviews and comments)]
  U --> D[(Profiles)]
  S --> E[(Follows)]
  L --> H[(Booklists and items)]
  N --> J[(Notifications)]
  M[Prometheus] -->|Scrape API Pods| R & U & S & L & N
  G[Grafana] --> M
```

The course deployment runs one MongoDB server with a logical database per service; each service only uses its own models, so moving a database to its own instance is a connection-string change. Identity records live in Keycloak's PostgreSQL. Cross-service references are IDs plus application-level access checks.

## Request path

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as Ingress (k8s) / Nginx (compose)
  participant A as API service
  participant K as Keycloak
  B->>G: GET /api/feed  (Authorization: Bearer access token)
  G->>A: route by path prefix (/api/feed -> reviews)
  A->>K: fetch realm JWKS (cached, backchannel URL)
  A->>A: verify signature, iss, aud, typ=Bearer
  A-->>B: 200 JSON
```

Path-prefix routing is defined twice and must be kept in step: `deploy/ingress/templates/ingress.yaml` (Kubernetes) and `apps/frontend/nginx/default.conf.template` (compose and the frontend container).

## Trust boundaries

| Caller → callee | Credential | Check |
| --- | --- | --- |
| Browser → any API | Keycloak access token | `KeycloakAuthGuard`: signature (JWKS), issuer, audience `socialbook`, `typ: Bearer` |
| Moderator → users admin routes | same token + realm role `admin` | `RolesGuard` |
| users → Keycloak Admin API | `socialbook-admin` client credentials | Keycloak realm-management roles (manage/view/query users) |
| social ↔ booklists, producers → notifications | `Authorization: Bearer $INTERNAL_API_KEY` | `InternalApiGuard` (constant-time compare). `/api/internal/*` is not routed by the ingress or Nginx. |
| Services → RabbitMQ / MongoDB | credentials from the `socialbook-data` Secret | broker / database auth |

## Events and delivery guarantees

```mermaid
flowchart LR
  C[Comment write] -->|same document: notificationPending| DB[(reviews DB)]
  DB --> Relay[Outbox relay, 1 s, batch 50]
  Relay -->|confirm channel, messageId = commentId| X{{socialbook.events}}
  BL[Booklists] -->|booklist.updated| X
  X -->|review.commented, booklist.updated| Q[socialbook.notification-delivery]
  Q --> Cons[Notifications consumer]
  Cons -->|upsert by sourceEventId| NDB[(notifications DB)]
  Q -.->|invalid, or failed twice| DLQ[socialbook.notification-dead-letter]
  X -->|import.requested| IQ[socialbook.imports - no worker yet]
```

1. Reviews writes the comment and its pending-notification marker in one MongoDB document, so the write succeeds even when the broker is down.
2. The relay reads up to 50 pending comments per second (partial index) and publishes each with the comment ID as message ID. After RabbitMQ confirms, it clears the marker. A comment whose event fails schema validation is marked `notificationFailed` and skipped, so it cannot block later comments.
3. Notifications validates the payload and message ID, upserts by event ID under a unique index, then acknowledges. Replays produce one notification. A write failure is retried once; a second failure (or an invalid message) goes to the dead-letter queue.
4. The Notifications page polls every ten seconds while visible.

This is at-least-once delivery with an idempotent consumer. Booklist notifications are best-effort (bounded follower lookup). `review.created` has no subscriber and `import.requested` has no worker yet.

## Read performance

The feed uses a descending ObjectId cursor, a projection and a hard limit, so deep pages avoid offset scans. Reading activity uses the reader + timestamp index. Recommendations blend the reader's genre averages with a small starter catalogue. See [measurements](performance.md).

## Known limits and next steps

- `apps/frontend/src/App.jsx` holds routing and state; pages live in `views/`, shared UI in `components/`, and the API client, session handling and formatting in `lib/`. The browser has no Keycloak dependency: sign-in goes through the users service (see [Keycloak](keycloak.md#login-and-token-refresh)).
- Routing is duplicated between the Ingress and the Nginx template (see above).
- Single MongoDB and RabbitMQ instances are availability limits.
- `/api/internal/*` relies on a shared key and on not being routed publicly. A NetworkPolicy or the optional mesh (`deploy/transport-security`) would add network-level isolation.
- Deleting a Keycloak account leaves the user's content in MongoDB (see [privacy](privacy.md)).
