# Phase 3.4.0 — Authorization audit

## 1. Executive summary

Five controllers define 38 distinct service/method/path operations. Five metrics endpoints and 25 Swagger endpoints bring the inventory to 68, excluding static Swagger assets, trailing-slash aliases and framework-generated HEAD/OPTIONS. Booklists registers the same controller in two modules.

Three High findings concern Booklists: anonymous disclosure of private list metadata and items, and authenticated insertion into another owner's list. Prioritize these alongside profile data minimization, legacy review attribution and containment of unauthenticated notification writes. Administrative endpoints already apply authentication followed by a role guard, but the backend accepts a configured frontend-client role where the documented contract specifies a realm role. Deployment reachability, actual account role assignments and service-account write grants require separate evidence.

| Severity | Confirmed | Suspected | Requires runtime verification |
|---|---:|---:|---:|
| Critical | 0 | 0 | 0 |
| High | 3 | 0 | 0 |
| Medium | 8 | 0 | 2 |
| Low | 6 | 0 | 0 |
| Informational | 1 | 0 | 0 |
| Total | 18 | 0 | 2 |

Confirmed refers to source behavior. Impact depending on reachable infrastructure, actual data or configured grants is stated separately.

## 2. Repository baseline

- Branch: `implementation/identity-data`.
- HEAD: `7cfee40c2fe551e28fe6de38a524912bc0703424`.
- Initial `git status --short`: empty. The audit path was absent.
- Latest five commits from `git log -5 --oneline`:

  1. `7cfee40` Remove duplicated authentication documentation
  2. `3f925f1` Migrate authentication to OIDC PKCE and remove legacy password grants
  3. `c115e61` Enforce strict JWT validation and add cryptographic security tests
  4. `d999cf8` Document Keycloak identity and audience configuration
  5. `aac0e24` Establish automated testing, coverage and CI gates

## 3. Audit scope and methodology

Static review of controller decorators, module wiring, bootstrap, DTOs and JSON schemas, persistence queries, Keycloak operations, RabbitMQ routing, frontend callers, ingress and development configuration, and test assertions. Compared implementation with [architecture](architecture-baseline.md), [data ownership](data-baseline.md), [Keycloak configuration](keycloak-configuration.md), [development setup](local-development.md), [test baseline](phase1-testing.md) and [repository README](../README.md). Code locations below are repository-relative unless a section specifies a shorter root. Test coverage describes assertions present in source. No tests, destructive admin operations, database changes or cluster probes were performed. Ignored environment files were not read.

## 4. Existing authentication infrastructure

- `apps/backend/src/auth/keycloak.guard.ts:22–45,47–96`, `ensureConfig` and `canActivate`: requires configured URL, realm, audience and SPA client ID, loads remote JWKS from the realm issuer and verifies the bearer JWT with RS256, issuer and audience checks. JOSE checks expiration and any not-before claim present. Required claims include `sub`, `exp`, `iat`, `typ` and `azp`. The guard requires a nonblank string subject, `typ=Bearer` and the configured authorized party. There is no separate token maximum-age policy on `iat`. Invalid or missing tokens produce 401. Only successfully verified payloads are attached to `request.user`.
- `auth/roles.decorator.ts:3–4` sets role metadata. `auth/roles.guard.ts:9–41` takes handler metadata before class metadata and requires **any** listed role. With role metadata, absent user or absent role claims yields 403. Without required roles it allows the request. It combines `realm_access.roles` with `resource_access[configuredClient].roles`. The guard assumes arrays without validating the claim shape.
- The five `apps/*/main.ts:5–14` call `apps/app-bootstrap.ts:19–46`, setting prefix `/api`, global DTO validation, input sanitization and CORS. There is no global authentication guard. Route guards are opt-in. The Users admin methods declare JWT first and roles second. No ordinary application endpoint has explicit reader-role enforcement.
- `apps/users/users.module.ts:1–19` is the sole application module providing `KeycloakAdminService`. Its `loadConfig`, `fetchAdminToken` and `request` methods (`auth/keycloak-admin.service.ts:18–39,158–187,207–239`) obtain administrative tokens via client credentials. Only the Users service values declare admin settings. The local launcher loads the same ignored backend environment file for all five processes, and all API modules load global configuration. If admin credentials are in that shared file, sibling processes inherit them. The generic Helm chart renders configured environment entries as literal values, so the documented Secret injection needs verification. See AUTHZ-012.

## 5. Complete endpoint inventory

Controller references use these paths under `apps/backend/src`:

- U: `apps/users/users.controller.ts`
- R: `apps/reviews/reviews.controller.ts`
- S: `apps/social/social.controller.ts`
- B: `booklists/booklists.controller.ts`
- N: `apps/notifications/notifications.controller.ts`

JWT means `KeycloakAuthGuard`. “JWT name” means the verified `preferred_username` or fallback `username`. The route includes the prefix seen by the receiving application. Health routes with identical names on separate services count separately. Shared ingress routes `/api/health` to Reviews. The checked-in ingress and frontend proxy omit internal routes and metrics. Direct service reachability is deployment-dependent.

| Service | HTTP method | Full route | Controller method | Authentication guard | Required roles | Identity source | Ownership enforcement | Finding IDs |
|---|---|---|---|---|---|---|---|---|
| Users | GET | /api/profile/:username | U:38 profile | None | None | Path target | Any matching account, email and attributes included | AUTHZ-004, 013 |
| Users | POST | /api/profile/image | U:70 updateProfileImage | JWT | None | JWT name | Upsert by caller username | AUTHZ-016 |
| Users | GET | /api/users | U:85 searchUsers | JWT | None | Query search term | Broad discovery, no caller relationship filter | AUTHZ-004, 017 |
| Users | POST | /api/admin/users/:username/enabled | U:96 setUserEnabled | JWT then RolesGuard | admin, realm or configured client | JWT roles and path target | Role gate, any resolved target | AUTHZ-005, 016, 018 |
| Users | DELETE | /api/admin/users/:username | U:113 deleteUser | JWT then RolesGuard | admin, realm or configured client | JWT roles and path target | Role gate, any resolved target | AUTHZ-005, 016, 018 |
| Users | GET | /api/health | U:125 health | None | None | None | Service status | — |
| Users | GET | /api/users/health | U:130 serviceHealth | None | None | None | Service status | — |
| Reviews | GET | /api/feed | R:36 getFeed | JWT | None | No viewer binding | All reviews | AUTHZ-015 |
| Reviews | GET | /api/shelf | R:42 getShelf | JWT | None | No viewer binding | Shared mutable process state | AUTHZ-007 |
| Reviews | GET | /api/recommendations | R:48 getRecommendations | JWT | None | No viewer binding | Shared catalog and weights | AUTHZ-015 |
| Reviews | GET | /api/reviews | R:54 getReviews | JWT | None | No viewer binding | All reviews | AUTHZ-015 |
| Reviews | GET | /api/books/:book | R:59 getBook | None | None | Path book | Book-filtered reviews and comment threads, no audience filter | AUTHZ-015 |
| Reviews | POST | /api/books/:book/reviews | R:69 addBookReview | JWT | None | JWT name, path book | Author bound to caller name | AUTHZ-016 |
| Reviews | POST | /api/reviews | R:98 createReview | JWT | None | Body user | Caller can choose stored author | AUTHZ-006, 007 |
| Reviews | POST | /api/reviews/:reviewId/comments | R:108 addReviewComment | JWT | None | JWT name, path review ID | Checks review exists | AUTHZ-015, 016 |
| Reviews | POST | /api/comments/:commentId/replies | R:130 addCommentReply | JWT | None | JWT name, path parent ID, body review ID | Checks parent exists, no review consistency check | AUTHZ-008, 016 |
| Reviews | POST | /api/imports | R:157 requestImport | JWT | None | Body query/source | Any authenticated caller can enqueue | AUTHZ-015 |
| Reviews | GET | /api/health | R:169 health | None | None | None | Status and build tag | — |
| Reviews | GET | /api/reviews/health | R:174 serviceHealth | None | None | None | Status and build tag | — |
| Social | GET | /api/friends | S:30 listFriends | JWT | None | JWT name | Query by caller ownerId | AUTHZ-016 |
| Social | POST | /api/friends | S:42 addFriend | JWT | None | JWT name, body friendId | Caller owns edge. Exact self-check only. | AUTHZ-009, 016, 020 |
| Social | GET | /api/friends/:friendId/booklists | S:60 getFriendBooklists | JWT | None | Path friendId | No relationship check. Downstream public-only query if reached. | AUTHZ-011 |
| Social | GET | /api/health | S:69 health | None | None | None | Service status | — |
| Social | GET | /api/social/health | S:74 serviceHealth | None | None | None | Service status | — |
| Booklists | GET | /api/booklists | B:39 searchBooklists | None | None | Query search term | Public only | — |
| Booklists | GET | /api/booklists/:ownerId | B:48 listBooklists | None | None | Path ownerId | Matches owner field across every visibility | AUTHZ-001 |
| Booklists | GET | /api/internal/booklists/public/:ownerId | B:57 listPublicBooklists | None | None | Path ownerId | Public only, any caller reaching service | AUTHZ-011 |
| Booklists | POST | /api/booklists | B:67 createBooklist | JWT | None | JWT name | Caller owns list, visibility defaults public | AUTHZ-016 |
| Booklists | GET | /api/booklists/:booklistId/items | B:80 listBooklistItems | None | None | Path list ID | Item lookup by list ID only | AUTHZ-002 |
| Booklists | POST | /api/booklists/:booklistId/items | B:90 addBooklistItem | JWT | None | JWT name as addedById, path list ID | Parent existence only | AUTHZ-003, 016 |
| Booklists | DELETE | /api/booklists/:booklistId | B:111 deleteBooklist | JWT | None | JWT name, path list ID | Owner compared before deleting items and list | AUTHZ-016 |
| Booklists | GET | /api/health | B:127 health | None | None | None | Service status | — |
| Booklists | GET | /api/booklists/health | B:132 serviceHealth | None | None | None | Service status | AUTHZ-019 |
| Notifications | GET | /api/notifications | N:36 listNotifications | JWT | None | JWT name | Query by recipient | AUTHZ-016 |
| Notifications | POST | /api/notifications/:notificationId/read | N:48 markNotificationRead | JWT | None | JWT name, path notification ID | Atomic ID and recipient filter | AUTHZ-016 |
| Notifications | POST | /api/internal/notifications | N:68 createNotification | None | None | Body targetUser and actor | Shape validation only | AUTHZ-010 |
| Notifications | GET | /api/health | N:89 health | None | None | None | Service status | — |
| Notifications | GET | /api/notifications/health | N:94 serviceHealth | None | None | None | Service status | — |

The following patterns expand once per listed service. Here `{service}` is the lowercase name from that service's `main.ts:7–11`. Swagger routes follow the checked-in bootstrap and installed dependency's `@nestjs/swagger/dist/swagger-module.js:70–170`. Static files under the Swagger UI prefix share its unauthenticated access policy.

| Service | HTTP method | Full route | Controller method | Authentication guard | Required roles | Identity source | Ownership enforcement | Finding IDs |
|---|---|---|---|---|---|---|---|---|
| All five | GET | /metrics | app-bootstrap.ts:85 adapter handler | None | None | None | Process and HTTP statistics | AUTHZ-014 |
| All five | GET | /api/docs/{service} | Swagger serveSwaggerUi | None | None | None | OpenAPI UI | AUTHZ-014 |
| All five | GET | /api/docs/{service}/swagger-ui-init.js | Swagger serveSwaggerUi | None | None | None | UI initialization with document | AUTHZ-014 |
| All five | GET | /api/docs/{service}/{service}/swagger-ui-init.js | Swagger serveSwaggerUi | None | None | None | Alternate UI initialization path | AUTHZ-014 |
| All five | GET | /api/docs/{service}-json | Swagger serveDefinitions | None | None | None | OpenAPI JSON | AUTHZ-014 |
| All five | GET | /api/docs/{service}-yaml | Swagger serveDefinitions | None | None | None | OpenAPI YAML | AUTHZ-014 |

The Booklists API module (`apps/booklists/booklists.module.ts:8–12`) registers B directly and imports the feature module, which also registers B (`booklists/booklists.module.ts:10–22`). Each route signature is counted once. B declares the parameterized owner route before `/booklists/health`, creating a static route-order conflict under normal Express matching. Dedicated `/api/health` has no such overlap.

## 6. Resource ownership analysis

Paths in this section are relative to `apps/backend/src`.

- **Profiles and images.** U:38 resolves the requested username through Keycloak and reads the Mongo profile by name. `profiles/profiles.service.ts:10–25` looks up and upserts by `username`. U:70 derives the image owner from the token and forwards only the URL. The profile read has no viewer check and exposes the fields listed in AUTHZ-004.
- **Reviews and comments.** R:69 passes JWT name to `app.service.ts:113–130`, and `reviews/reviews.service.ts:65–78` persists it as `user`. R:98 reaches the same persistence method using body `user`. R:108 checks review existence and stores a separate comment whose `user` is the caller. R:130 checks the parent ID, then persists the caller-supplied review ID separately. `comments/comments.service.ts:17–34` writes `reviewId`, `parentCommentId` and `user`; reads join by review IDs. There are no controller endpoints for updating or deleting reviews or comments. The cover-based deletion helper and embedded-comment update in `reviews/reviews.service.ts:39–42,81–91` have no production caller identified.
- **Shelf, feed and recommendations.** `app.service.ts:39–91,184–195,212–224` exposes one process-local shelf, mutated by finished reviews through legacy creation. Feed queries all reviews and recommendations score shared fixtures. Nothing reads a requesting user's preference records. The public book path loads all reviews for the title and their threads (`app.service.ts:94–109`, `reviews/reviews.service.ts:25–36`). The visibility contract applies to future private reading activity and personalized data. Current review status alone does not establish a private-review classification.
- **Booklists and items.** `booklists/booklists.service.ts:31–69` sets caller ownership on creation and limits search and the internal listing to public lists. The general owner listing filters only by the supplied owner name, including private and unlisted rows. Lines 72–93 check only parent existence when adding items and query only by list ID on reads. Item notes and attribution are returned with the stored rows. Lines 95–102 compare caller and stored owner before separate child and parent deletes. The final delete filter uses only ID after that check. Authorization and consistency under concurrent mutation merit tests when write operations expand.
- **Friends and followers.** `friends/friends.service.ts:10–24` queries by JWT-derived owner and creates a directed owner-to-target edge. There is no account lookup or reciprocal acceptance. The controller rejects an exact self-name match. `friends/friend.schema.ts:6–16` declares a unique ordered pair, and `database/database.module.ts:9–15` enables automatic indexing. The service does not handle duplicate-key errors explicitly, and existing deployed index state remains unverified. No removal or follower-list endpoint is registered. Booklists reverses the lookup by `friendId` for public follower notifications.
- **Notifications.** `notifications/notifications.service.ts:23–54` stores body-originated recipient and actor on internal creation, queries by recipient for reads and uses both notification ID and recipient for mark-read. Another recipient's ID yields the same controller 404 as a nonexistent ID. A valid browser token cannot set the recipient on those two protected routes.

## 7. User identity analysis

| Identity | Source and persistent use | Migration implication |
|---|---|---|
| `sub` | Required and verified in `auth/keycloak.guard.ts:69–91`. No application persistence filter uses it. | Adopt a typed principal and enforce immutable subject ownership. |
| `preferred_username`, fallback `username` | JWT-derived in U:70, R:69/108/130, S:30/42, B:67/90/111 and N:36/48. `App.jsx:330–355` builds display identity from claims. | Keep usernames for display and lookup. Resolve subjects at trust boundaries. Test rename, recycled names and missing display claims. |
| `username` | Keycloak exact lookup target for public profiles and admin writes, Mongo profile key and image upsert key. Frontend routes and friend input use usernames. | Persist profile subject separately from public handles. Define alias, rename and orphan policies. |
| `ownerId`, `addedById` | Booklist owner and item author are persisted names. Path ownerId selects arbitrary records. Friends ownerId is a persisted name; reverse lookup emits those owners as recipients. | Backfill Booklists and Social relationships by verified mapping. Treat unresolved rows explicitly. |
| `friendId` | Body or URL selects a target by name. Social stores it verbatim after validation and passes it to Booklists as owner selector. | Resolve canonical target identity before self-check and uniqueness enforcement. |
| `user` (author) | Review and Comment schemas store name. Legacy review route takes it from body. Existing responses and review events carry the same field. | Derive authorship from verified identity now when fixing the route. Legacy rows may need provenance review before backfill. |
| `user` (recipient), `targetUser`, `actor` | Notification `user` is the recipient key. Internal body controls targetUser and actor. Review comment events target stored review/parent user. Booklist events carry ownerId and follower targetUser. | Version event contracts and migrate actor and recipient references with the services. |
| `id`, `userId`, `authorId`, `recipientId` | Keycloak user representation `id` appears in search and admin targeting. `userId` is the Keycloak account ID in `fetchUserById`. Persisted author and recipient equivalents are mostly named `user`, not `authorId` or `recipientId`. Mongo object IDs select aggregate records, not accounts. | Keep account identifiers distinct from Mongo object IDs and apply object-level authorization after resolving the target. |

Username rename/reuse risk is structural. Whether earlier data becomes reachable across accounts depends on account lifecycle and stored data. Missing ownership, visibility or producer checks can be closed independently of renaming stored fields. Prefer removing unsafe legacy entry points or implementing durable subject-based authorization with a migration plan over building a new username authorization layer.

## 8. Service-to-service authorization

| Caller → receiver | Interface and purpose | Authentication, authorization and identity | Ownership and exposure |
|---|---|---|---|
| Social → Booklists | GET /api/internal/booklists/public/:ownerId, fetch another reader's public lists | `BooklistsClientService.listPublicByOwner` sends only Accept and an encoded path target. It constructs a path missing /api. No JWT or workload credential is propagated. | Receiver reads its own data and filters public visibility. Any caller reaching the correct path gets the same public projection. Ingress omission is a routing choice. |
| Booklists → Social-owned data | In-process `FriendsService.listFollowers`, to select notification recipients | No authenticated API or message on this path. Booklists imports FriendsModule and queries through its own Mongo connection. It passes list owner as friendId and receives follower names. | Cross-domain dependency. If the two logical databases are isolated as documented locally, the query uses the Booklists database's Friends model and may see no authoritative edges. A shared connection violates target isolation. See AUTHZ-011. |
| Reviews → RabbitMQ → Reviews/Booklists QueueService instances | `review.created` to notifications, recommendations and feed-fanout queues | AMQP connection parameters from process configuration. Message body carries the review author and content. Routing and JSON schema validation apply without a verified end-user or workload identity in the message. | Both importing services register consumers. Source handlers validate, log and ACK. They implement no durable notification, recommendation or feed projection. |
| Reviews → RabbitMQ → same consumers | `review.commented` to comments queue, `import.requested` to imports queue | Same broker boundary. Comment events carry actor, target and object IDs. Imports carry query/source without caller identity. | No cross-database writes in these handlers. No import execution or notification persistence is wired here. |
| Booklists → RabbitMQ → same consumers | `booklist.updated` to notifications queue | Same broker boundary. Public-only producer emits owner, target, list ID and message. A payload with list ID selects the Booklists notification schema. | Followers are sourced through the Friends model. Consumers log and ACK instead of calling Notifications. |
| Unidentified caller → Notifications | POST /api/internal/notifications, durable notification creation | No caller authentication or authorization. JSON schema validates shape. Caller supplies recipient, actor and links. | Notifications writes its own collection. There is no production repository caller. Anyone reaching this service interface can submit a valid creation request. |
| Users → Keycloak | Client credentials, exact user lookup, discovery, account update/delete | Uses distinct service-account credentials and Keycloak Admin API authorization. Browser token is checked in Users where applicable. Users resolves a username to Keycloak ID for mutations. | Identity records remain in Keycloak. Public profile and reader search proxy selected identity data. Lookup and client authentication have historical local evidence. Write grants remain unverified. |
| Guarded services → Keycloak | Realm JWKS, verification key discovery | Public key retrieval followed by JWT signature and claim checks. Authenticated requests attach verified claims locally. | No end-user token forwarded to JWKS. TLS and trusted issuer configuration protect the key-discovery channel. |

Evidence: `apps/backend/src/apps/social/booklists-client.service.ts:10–33`, B:56–63, `booklists/booklists.module.ts:10–22`, `booklists/booklists.service.ts:105–145`, `queue/queue.service.ts:44–74,89–221`, R:155–165, N:67–85, and `auth/keycloak-admin.service.ts:42–204`. The two QueueModule imports are in `apps/reviews/reviews.module.ts:12–17` and `booklists/booklists.module.ts:11–13`. Broker permissions and connectivity are external. A broker identity granted publishing rights could submit schema-valid messages, but the code supplies no evidence about which deployed identities have those rights. Schema validation establishes event shape.

Strict TLS remains mandatory for deployed communications, including proxy upstreams, internal HTTP, Keycloak, RabbitMQ and MongoDB. Checked-in HTTP URLs for the Social client and frontend Nginx upstreams show gaps in repository defaults. Local plaintext is documented for synthetic development only. Verify effective trust, certificates, broker ACLs and exposure after Phase 5, as requested. The architecture baseline references an older feasibility milestone.

## 9. Frontend authorization analysis

- `apps/frontend/src/App.jsx:20–69,296–298,330–355` initializes Keycloak code flow with PKCE S256 and uses the adapter's in-memory token. `fetchWithToken` refreshes near expiry through `updateToken(30)`; refresh failure clears the token and raises a sign-in message. Login, signup and logout route through Keycloak.
- Lines 71–92 and 1136–1197 derive UI admin status from decoded realm roles and roles from **all** clients. The UI accepts realm-admin, real-admin or admin. The backend accepts only admin from the realm or the configured client. The UI can show admin analytics/navigation for a role that the backend rejects. Lines 1360–1367 and 1445–1454 conditionally expose navigation and render access denied outside admin mode. No account enable/delete request handler was identified in App.jsx. Server role checks remain authoritative.
- Lines 639–692, 745–754, 801–847, 858–892, 922–1004 and 1922–1933 show display usernames in profile and list URLs, typed friendId in the friendship body, booklist/review/comment IDs as targets, and caller-supplied review ID for replies. Main review, image, comment and item submissions do not explicitly send acting author/owner. The UI hides the list delete control based on username equality, while the backend independently checks deletion ownership. Hiding controls does not cover the public list reads or unscoped item write.
- `authFetch` turns non-2xx into exceptions carrying response text. Feature handlers generally display errors. There is no shared differentiation between an API 401 and 403 after a successful token refresh. Profile UI displays returned email at line 1766. Reader results use ID as a key and display username and names (2072–2089).
- Global search (470–513) debounces 300 ms, queries public booklists separately from token-required `GET /api/users?search=...` and combines both with Promise.all. Effect cleanup prevents late responses from overwriting the new query. Old results can remain visible during the debounce while prior loading/error state is preserved. Reader 404 maps to empty, other non-2xx fails the combined view and booklist HTTP failure maps to empty. A reader miss should be a successful empty result. Reader results navigate to profiles. Adding a friend is a separate typed-username form that posts then refreshes the owner's friends list (858–884). A successful search provides no server-side prerequisite for creation.

## 10. Confirmed security and functionality findings

### AUTHZ-001 — Private list metadata exposed by owner lookup
**High · Confirmed · Booklists GET /api/booklists/:ownerId.** B:47–54 `listBooklists` and `apps/backend/src/booklists/booklists.service.ts:44–46` `findByOwner` return every visibility by a caller-supplied owner without authentication. Private descriptions and list identifiers are exposed, and unlisted rows can be discovered. In 3.4.6, prioritize separate public projections and authenticated owner reads. Specify unlisted link policy in 3.4.1. Test anonymous and second-account exclusion of private/unlisted lists, public discovery and owner access.

### AUTHZ-002 — Private booklist items readable by ID
**High · Confirmed · Booklists GET /api/booklists/:booklistId/items.** B:79–85 `listBooklistItems` and `booklists/booklists.service.ts:91–93` `listItems` query children directly, skipping parent visibility and ownership. Contents and notes can be read by callers with the ID. In 3.4.6 authorize from the parent before reading children and enforce the agreed unlisted policy. Test anonymous, cross-account, owner, public, unlisted and nonexistent-parent cases.

### AUTHZ-003 — Cross-account booklist item insertion
**High · Confirmed · Booklists POST /api/booklists/:booklistId/items.** B:88–106 `addBooklistItem` and `booklists/booklists.service.ts:72–88` `addItem` derive the adder from JWT but check only parent existence, then create the item and increment the count. Unauthorized inserts change another owner's list, including private lists. Public updates can also trigger a follower event attributed to the owner. Prioritize owner-authorized and consistent writes in 3.4.6. Test denial for another owner across all visibilities with no item, count or message side effects and success for the owner.

### AUTHZ-004 — Profile and discovery disclose unnecessary identity fields
**Medium · Confirmed · Users GET /api/profile/:username and GET /api/users.** U:37–57 `profile` exposes username, firstName, lastName, email, the entire Keycloak attributes object or an empty object, and an image URL when present, anonymously. U:83–90 `searchUsers` requires only a valid token. `auth/keycloak-admin.service.ts:68–97` `searchUsers` maps id, username, firstName, lastName and email. Search does not return the attributes object. Actual populated attributes can vary. The architecture's public profile boundary requires a deliberate projection. In 3.4.3 allowlist approved public fields, keep private fields in separately authorized contexts and decide discoverability. Test anonymous and ordinary-caller JSON for excluded email/attributes, including arbitrary upstream attributes.

### AUTHZ-005 — Client role accepted for realm-admin operations
**Medium · Confirmed · Users POST /api/admin/users/:username/enabled and DELETE /api/admin/users/:username.** U:93–121 `setUserEnabled` and `deleteUser`, plus `auth/roles.guard.ts:9–41` `canActivate`, accept either realm admin or the configured SPA client's admin role. This diverges from the documented realm-role contract. Elevation would require an issued token with that client role and working service-account grants. The frontend also recognizes unrelated client roles for display. In 3.4.2 enforce realm-role metadata and validate role arrays; align UI and verify assignments in 3.4.4. Test no token, no role, client-only admin, unrelated client, malformed claims, legitimate realm admin and any-role semantics as specified in the matrix.

### AUTHZ-006 — Legacy review creation trusts author in request body
**Medium · Confirmed · Reviews POST /api/reviews.** R:96–104 `createReview`, `dto/app.dto.ts:59–83` `CreateReviewDto`, `app.service.ts:184–205` `addReview` and `reviews/reviews.service.ts:65–78` `create` store body user and propagate it through response/feed/event attribution. Authentication leaves the caller free to impersonate an author in application data. In 3.4.5 remove the redundant legacy entry point once compatibility is decided or bind it to the verified principal through the common creation path. Test forged user input, persisted author and event actor.

### AUTHZ-007 — Shelf shared across authenticated accounts
**Medium · Confirmed · Reviews GET /api/shelf and POST /api/reviews.** R:40–44 `getShelf` and `app.service.ts:39–56,81–83,184–195` expose a common fixture that legacy finished-review creation mutates. One authenticated user's submitted reading activity affects another's shelf on the same instance. There is no owner-scoped shelf database query. In 3.4.6 remove the shared mutation and implement the private shelf contract in Booklists with durable subject ownership as planned in 3.5. Test isolation between two readers, no legacy cross-account mutation and restart consistency once persisted.

### AUTHZ-008 — Reply can point to an unrelated review
**Medium · Confirmed · Reviews POST /api/comments/:commentId/replies.** R:128–152 `addCommentReply`, `app.service.ts:153–181` `addReplyToComment` and `comments/comments.service.ts:17–34` check parent existence but store body reviewId independently. This permits inconsistent threads and event links, with actor bound to token and recipient taken from parent. In 3.4.5 derive the review from the parent and enforce audience policy for that review. Test wrong or nonexistent review, restricted review when supported, valid reply and no side effects on rejection.

### AUTHZ-009 — Nonexistent friendship targets accepted
**Medium · Confirmed · Social POST /api/friends.** S:40–55 `addFriend`, `friends/friends.service.ts:15–18` `addFriend` and `friend.schema.ts:6–16` require a target string but do not validate the account. Exact name equality blocks simple self-following. Ownership comes from the token. Case/alias variants would create separate raw-name edges and may represent self if identity resolution treats them as equivalent. In 3.4.7 resolve the target through Users with appropriate service authorization, compare stable identities and store canonical edges with the 3.5 migration. Test nonexistent, exact and equivalent self, disabled-account policy, two independent owners and a valid target.

### AUTHZ-010 — Internal notification write accepts unauthenticated callers
**Medium · Confirmed · Notifications POST /api/internal/notifications.** N:67–85 `createNotification`, `schemas/api/create-notification-request.schema.json` and `notifications/notifications.service.ts:23–34` `create` allow caller-controlled recipient, actor and content to be persisted after schema validation. Any caller with direct service reachability can forge notifications. External ingress exposure is unverified and is absent from the checked-in dedicated routes. In 3.4.8 remove the unused HTTP writer if events replace it or require explicit producer identity and permissions. Prioritize before exposing it or wiring producers. Test unauthenticated and unauthorized workloads, SPA token denial, trusted producer success and unchanged recipient isolation.

### AUTHZ-011 — Social–Booklists boundary relies on a broken URL and shared model wiring
**Low · Confirmed · Social GET /api/friends/:friendId/booklists and Booklists GET /api/internal/booklists/public/:ownerId.** S:58–65 `getFriendBooklists` calls `apps/social/booklists-client.service.ts:10–33` `listPublicByOwner` without /api and without workload authorization. It does not check the caller follows the target. B:56–63 only returns public lists, so this alone does not disclose private lists. Booklists also calls `FriendsService.listFollowers` directly via its own DB connection (`booklists/booklists.module.ts:10–22`, `booklists/booklists.service.ts:105–145`). In 3.4.7 decide whether this route offers public discovery or relationship-scoped access. Align paths and trust policy, then enforce service DB isolation in 3.7. Test actual prefixed path, allowed visibility, intended relationship rules, service credential policy and follower routing with separate databases.

### AUTHZ-012 — Shared local configuration grants access to Users credentials
**Medium · Confirmed configuration behavior · All backend processes; Users discovery and admin routes.** `scripts/dev-start.sh:15–25` launches all services with a common ignored configuration file. `auth/keycloak-admin.service.ts:18–39` reads admin variables from process environment. Only Users needs them. Presence or values in the actual file were not inspected. `deploy/backend/chart/templates/deployment.yaml:27–33` uses literal env rendering, and the Users values include placeholders. In 3.4.4 scope local injection to Users and use Secret references for deployed credentials. Test rendered references and sibling environment exclusion using synthetic names/values.

### AUTHZ-013 — Profile relays upstream error bodies
**Low · Confirmed · Users GET /api/profile/:username.** U:58–65 `profile` forwards service error messages. `auth/keycloak-admin.service.ts:42–65` `findUserByUsername` puts non-success upstream response bodies into errors. A public caller can receive upstream diagnostics if an upstream error occurs. Exact content depends on Keycloak. In 3.4.3 map to bounded client errors and keep sanitized diagnostics server-side. Test upstream forbidden/unavailable and normal not-found paths.

### AUTHZ-014 — Unauthenticated operational endpoints
**Low · Confirmed · All metrics and Swagger endpoints.** `apps/app-bootstrap.ts:65–98` registers unauthenticated process/HTTP metrics and Swagger definitions. Unknown-path metrics use raw req.path when no route template is present. Public health is a deliberate probe interface. In 3.4.1/3.4.10 define docs and scrape exposure and use bounded route labels. Test the agreed exposure, authorized scrapes and metric label bounds.

### AUTHZ-019 — Booklists route registration can shadow service health
**Low · Confirmed route layout · Booklists GET /api/booklists/health.** The Booklists module registrations cited in section 5 duplicate the controller. B:47–54 `listBooklists` precedes B:131–134 `serviceHealth`, so the parameter route can match the literal health request. In 3.4.10 register the controller once and remove the path collision. Test the health response and owner lookups via the real application module.

### AUTHZ-020 — Friendship duplicate errors have no API contract
**Low · Confirmed · Social POST /api/friends.** S:40–55 `addFriend` and `friends/friends.service.ts:15–18` call create without mapping duplicate-key failures. With the unique index in place, repeats can become a generic server error. In 3.4.7/3.8 define idempotency or 409 and verify canonical index enforcement. Test repeat and concurrent duplicate requests for the same owner/target and independent edges for different owners.

### AUTHZ-015 — Shared content and async operations lack an explicit audience policy
**Informational · Confirmed design observation · Reviews feed, recommendations, reviews, book details, comments and imports.** R:34–65,106–125,155–165 and `app.service.ts:75–109,133–150,212–224` implement global review reads, shared recommendations, comments on any existing review and authenticated import enqueue. Public catalog/published reviews are intentional in the architecture. There is no implemented private review classification or subject-specific recommendation input to establish a current confidentiality breach from those routes alone. In 3.4.1 specify public/signed-in/personal/moderation rules and import permissions. In 3.4.5/3.4.6 apply the agreed audience model. Test explicit publication, allowed comments, restricted visibility when implemented and import permissions/no enqueue on denial.

### AUTHZ-016 — Ownership keys depend on mutable usernames
**Low · Confirmed structural dependency · Profiles, reviews, comments, friends, booklists and notifications.** U:70, R:69/108/130, S:30/42, B:67/90/111, N:36/48 and the persistence paths in sections 6–7 use username claims for ownership. Admin paths also select targets by username before resolving account ID. The validated subject is available but unused for resource authorization. Rename/reassignment impact depends on Keycloak policy and data. In 3.5 adopt subject-based keys and in 3.8 migrate mapped rows, quarantine ambiguous rows and enforce constraints. Test renames, replacement accounts, missing display claims, legacy rows and authenticated attempts to override acting identity.

## 11. Suspected issues and runtime verification requirements

### AUTHZ-017 — Browser reader-search HTTP 500 unresolved
**Medium · Requires runtime verification · Users GET /api/users and global reader search.** U:83–90 `searchUsers` lets normal upstream/network/parse errors escape as generic HTTP 500. `auth/keycloak-admin.service.ts:68–97,158–187` obtains a service token and parses search JSON. `apps/frontend/src/App.jsx:33–69,470–513` uses a refreshed SPA token and treats reader errors as described above. `apps/frontend/nginx/default.conf.template:75–80`, `apps/frontend/vite.config.js:10–24` and `deploy/ingress/templates/ingress.yaml:122–128` provide Users routing. Reported direct service success for matching and missing users does not verify the browser flow. Capture sanitized local request status, route destination, JWT error class and Users upstream error class. Distinguish auth failures, successful empty responses, upstream outages and stale UI state. In 3.4.3 add controlled upstream error mapping and query-keyed UI behavior. In 3.4.9/3.4.10 test authenticated hit/miss, missing/expired token, 403, dependency failure, delayed older response and independent booklist results.

### AUTHZ-018 — Administrative write grants and target policy unverified
**Medium · Requires runtime verification · Users POST /api/admin/users/:username/enabled and DELETE /api/admin/users/:username.** U:93–121 and `auth/keycloak-admin.service.ts:100–156,190–204` implement guarded target selection, exact username resolution, DELETE by Keycloak ID and GET followed by PUT with merged representation for status changes. `dto/app.dto.ts:85–89` validates the boolean. Documented local evidence covers authentication and lookup (`docs/keycloak-configuration.md:54–72,119–126`), with no exact write grants documented. Upstream errors escape these handlers, and code has no special treatment for self, last admin, peer admin, service accounts or application-data cleanup. In 3.4.4 inventory effective permissions, decide protected targets and audit requirements, use narrow updates and map provider errors. Verify with mocks and separately approved disposable local accounts only. Test denial for regular and client-role callers after role alignment, missing target, allowed scope, dependency denial, preservation of unrelated fields and agreed protected targets. No destructive operation was executed.

Other runtime questions are attached to the relevant confirmed findings. They include the effective ingress and NetworkPolicy exposure, Mongo unique-index state, per-service Mongo credentials, broker TLS and ACLs, account rename/reuse policy and real Keycloak attribute populations. Static TLS configuration gaps are documented in section 8. Deployment feasibility verification remains deferred until after Phase 5.

## 12. Existing test coverage and missing tests

| Coverage type | Existing evidence under apps/backend/test | Gaps to close |
|---|---|---|
| Mocked guard unit tests | `auth.spec.ts:61–115,132–197` checks missing config/bearer, failed verification, verified payload attachment, no metadata, realm admin, regular user, absent user, configured-client acceptance and unrelated-client denial. | Realm-only behavior, malformed role arrays and the full permission matrix. |
| Cryptographic guard tests | `jwt-verification.spec.ts:143–229` uses signed tokens and local JWKS transport, including issuer/audience mismatch, expiration, future not-before, missing claims, wrong token type and authorized party, invalid signature, unsupported algorithm and malformed tokens. | Exercise composed guard behavior across representative HTTP endpoints. These tests are separate from live Keycloak. |
| HTTP endpoint tests with mocked dependencies | `endpoints.spec.ts:221–320` checks removed password paths, anonymous and invalid search, regular-user admin delete denial and authenticated search. Lines 325–518 cover feed authentication, review rating, missing review, friend authentication and self-follow, invalid friend input, Booklists creation authentication and Notifications authentication/no identity/not found. | Add enable-route role tests, both successful admin paths backed by bounded test doubles, two-account object tests and anonymous internal-route denial. The mocked notification 404 is not a two-account DB check. |
| Mocked controller/service/persistence tests | `controller-branches.spec.ts:31–72,89–157,168–236` covers image/author propagation, target errors and service delegation. `persistence.spec.ts:33–128,138–214,236–313` checks owner-scoped friend/profile/notification queries, owner/nonowner deletion, public search and suppression of private list events. Owner item success lacks a cross-account item test. | Assert denied operations never mutate state or publish. Add forged identity fields, public profile/discovery serialization, nonexistent friendships, alias self and duplicate concurrency, and visibility for metadata/items. Add reply parent/review consistency and shared shelf isolation. |
| Mocked provider and contract tests | `keycloak-admin.spec.ts:36–150` tests client credentials, configuration failure, missing token and forbidden upstream requests with mocked transport. `contracts.spec.ts` covers schema checks and mocked messaging, including TODOs for durable processing and broker failure at 182–183. | Verify explicit producer ACLs, notification write denial, duplicate/index integrity, sanitized dependency errors and scoped admin operations. |
| Live integration | No live two-account authorization, deployed service credential, TLS or admin-write suite was identified in the checked-in backend tests. The Keycloak setup document records earlier local lookup verification separately. | After the applicable milestones, verify with real identities, separate DB users and broker principals, and test that cross-service and cross-account operations fail securely. |

Build the HTTP regression set in 3.4.9 from the matrix and finding-specific cases. Include an explicit allowed case for each negative test and verify stored state or publish calls when an operation is denied.

## 13. Recommended remediation order

| Phase | Recommended work |
|---|---|
| 3.4.1 — Endpoint permission matrix | Record public, authenticated, owner, role and workload requirements. Resolve unlisted links, review/activity audience, import permissions, admin target policy and ops exposure. |
| 3.4.2 — Realm-role authorization | Make admin authority realm-scoped and align frontend display with backend policy (005). Specify any/all semantics explicitly. |
| 3.4.3 — User profiles and discovery | Minimize and allowlist profile/search fields, normalize upstream errors and verify the reader-search browser path (004, 013, 017). |
| 3.4.4 — Administrative permissions | Restrict injected credentials and verify effective grants and protected targets (005, 012, 018). |
| 3.4.5 — Review and comment ownership | Eliminate legacy author override and enforce parent/review consistency and reply audience (006, 008, 015). |
| 3.4.6 — Booklist and shelf ownership | Close 001–003 first and remove shared shelf mutation (007). Coordinate with stable subjects for durable ownership. |
| 3.4.7 — Friendship functionality | Validate canonical target identity, define duplicate response, align public listing and service boundaries (009, 011, 020). |
| 3.4.8 — Notification ownership | Preserve recipient filters and remove or authenticate the internal writer (010), with producer trust enforced when events persist notifications. |
| 3.4.9 — Authorization failure tests | Cover the negative paths in section 12 and every confirmed finding. Bring critical-path regression cases into the corresponding implementation changes. |
| 3.4.10 — Regression, documentation and CI | Document and verify route/auth behavior and operating exposure. Remove duplicate route wiring, and cover frontend failure and stale search states. |

After 3.4.1 establishes semantics, pull the High Booklists work forward from 3.4.6. Address the unauthenticated notification writer before it is reachable by callers beyond its intended producers. Prioritize the legacy review-author route and public identity projection alongside those changes.

## 14. Dependencies on later implementation phases

- **3.5 — Stable identities.** Use verified subjects for ownership, authorship, recipients and edges. Keep usernames as display/lookup fields. Changes to visibility, role enforcement, legacy endpoints and producer authentication can proceed without awaiting migration.
- **3.7 — Database isolation.** Remove Booklists' direct dependency on Social-owned storage. Verify service-specific credentials and authorized cross-service communication.
- **3.8 — Schema constraints and migration.** Backfill verifiable identity mappings, address ambiguous legacy attribution and stale edges, and enforce canonical uniqueness and parent/child consistency as appropriate.
- **3.10 — Security and isolation tests.** Verify two-account and cross-service restrictions against realistic infrastructure, including granular database and broker ACLs. Live deployment feasibility follows Phase 5 and retains strict TLS.

Human decisions for the matrix include the exact public identity projection and discovery audience, the unlisted list link model, the distinction between public and personalized activity, who can initiate imports, protected administrative targets and deletion lifecycle, and whether successful duplicate friendship creation returns the existing edge or a conflict.

## 15. Acceptance checklist for Phase 3.4.0

- [x] Recorded branch, HEAD, recent history and initial worktree status.
- [x] Inspected the five controllers, including the feature-module Booklists controller, plus bootstrap operations.
- [x] Traced authentication, roles, ownership, frontend flows, message boundaries and test assertions.
- [x] Verified the known friendship and profile behavior in source. Recorded search and administrative-write runtime questions.
- [x] Classified source-confirmed findings, indicated deployment-dependent impact and mapped regression cases and implementation phases.
- [x] Created the audit as the only repository change. Final checks are reported with the deliverable.
