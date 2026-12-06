# Phase 3.4.6a — Urgent Booklists authorization

## 1. Starting repository baseline

- Branch: `implementation/identity-data`.
- HEAD: `5c02a8daa46d770bb33e9a7f70411d9cd80aed55`, matching the expected baseline.
- Working tree: clean at the start.
- Recent commits: `5c02a8d` Enforce strict realm-role authorization across microservices, `8d5174c` Define endpoint authorization and resource ownership matrix, `649f9ec` Document authorization audit and security findings, `7cfee40` Remove duplicated authentication documentation, `3f925f1` Migrate authentication to OIDC PKCE and remove legacy password grants.

The [authorization audit](authorization-audit.md), [target matrix](authorization-matrix.md), [realm-authorization record](phase3.4.2-realm-authorization.md), [architecture](architecture-baseline.md) and [data ownership baseline](data-baseline.md) govern the scope.

## 2. Implementation overview

At baseline, public owner lookup selected by stored username across every visibility, item reads queried children directly, and item creation checked only that the parent existed. List deletion used a username comparison before separate writes. The schema and service defaulted to public, and the same controller was registered by both the API and feature modules. The frontend used the owner public route as its own collection, compared usernames to show delete controls and fetched all items anonymously.

The public queries now require intentionally public visibility. The owner collection, owner item reads and writes require an exact Keycloak subject. Private, unlisted, inaccessible, ambiguous and missing lists have no accidental public path. Mixed item reads validate supplied credentials and choose the response projection after authorizing the parent. Delete returns 204 on success.

## 3. Changed files

| Area | Files |
|---|---|
| Shared auth | `apps/backend/src/auth/optional-keycloak.guard.ts` (new), `realm-roles.ts`, `roles.guard.ts`, `roles.decorator.ts` |
| Booklists API | `apps/backend/src/booklists/booklists.controller.ts`, `booklists.dto.ts` (new), `booklists.module.ts`, `apps/backend/src/apps/booklists/booklists.module.ts` |
| Booklists persistence | `apps/backend/src/booklists/booklists.service.ts`, `booklist.schema.ts`, `booklist-item.schema.ts` |
| Frontend and proxy routing | `apps/frontend/src/App.jsx`, `apps/frontend/vite.config.js`, `apps/frontend/nginx/default.conf.template`, `deploy/ingress/templates/ingress.yaml` |
| Tests | `apps/backend/test/booklists-authorization.spec.ts`, `booklists-mongo.spec.ts`, `helpers/http-jwt.ts` (new), `endpoints.spec.ts`, `controller-branches.spec.ts`, `persistence.spec.ts` |
| Documentation | This record. The original audit and approved target matrix are preserved. |

## 4. Stable subject ownership

- **Booklist `ownerSubject`:** Immutable string, required for new lists and derived exclusively from the verified JWT `sub`. `ownerUsername` is optional, copied from the verified token at creation for public display/lookup only. Legacy `ownerId` remains an optional schema field for compatibility.
- **Item `addedBySubject`:** Immutable string, required for new items and derived from the verified owner's JWT `sub`. Historical `addedById` stays optional for compatibility. Items continue to reference their parent through `booklistId`.
- **Booklist `publicationConfirmed`:** Defaults to false and becomes true on explicit public creation. Public access also requires public visibility and a verified subject binding. **`mutationLock`** is an internal operation token used to serialize competing writes.
- **Indexes:** New owner collection index `{ ownerSubject: 1, updatedAt: -1 }` and public owner lookup index `{ ownerUsername: 1, visibility: 1, publicationConfirmed: 1, updatedAt: -1 }`. Item index on `booklistId, position` remains. Index creation is handled through the repository's existing Mongoose configuration. No old index is dropped by this change.

Phase 3.5 should reuse the explicit subject fields. A username change does not change authorization. Public lookup uses the original display snapshot until a verified update strategy exists, so a renamed or recycled handle can still affect public attribution or discoverability. It confers no owner access.

## 5. Legacy ownership and visibility

The earlier public default left no reliable distinction between an explicit public choice and the default. Historical records without a verified subject are excluded from owner reads and writes, and records without confirmed publication are excluded from public reads. An old `visibility: public` flag, a matching JWT username or a fresh identity lookup by that username cannot establish either fact. Existing data remains for reconciliation. No application database was modified.

Later restoration requires reliable historical owner evidence and independent publication evidence or an authorized visibility decision. Use 3.5 for the ownership contract and 3.8 for an approved reconciliation, backfill and index plan. Unresolved data stays concealed. The team may separately approve reseeding disposable local fixtures. Such a decision does not apply to existing shared or remote data.

## 6. Private-by-default creation

The schema and service default to private. Explicit `public` and `unlisted` choices pass DTO validation. Invalid values, including null, are rejected with 400. DTO whitelisting rejects undeclared fields and service code builds explicit writes. Owner, actor, lock and publication provenance fields cannot be supplied by clients. Item input requires a nonblank string book reference and valid optional notes and nonnegative integer position. Authoritative catalog membership depends on the later stable catalog work.

## 7. Endpoint contracts

| Endpoint | Implemented behavior |
|---|---|
| GET `/api/booklists?search=...` | Anonymous public discovery of confirmed public lists only. Filters apply in MongoDB before limiting results. |
| GET `/api/booklists/:ownerId` | Public-only collection keyed by the published handle, including when requested by the owner. Reserved selector: `health`. |
| GET `/api/internal/booklists/public/:ownerId` | Same public filter and serializer. No new public ingress route. Workload authorization and the Social client's existing path problem remain 3.4.7 / 3.7 work. |
| GET `/api/me/booklists` | New authenticated owner-scoped collection. Realm `user` or `admin`. Missing/invalid authentication 401 and missing role 403. Reject query selectors with 400. Empty ownership returns `{ "booklists": [] }`. |
| POST `/api/booklists` | Application role, verified owner, validated body, 201 with owner summary. |
| GET `/api/booklists/:booklistId/items` | Mixed access. Confirmed public parent gives public items. Application role plus matching owner gives owner items for any visibility. Unknown and concealed parents share the same 404. |
| POST `/api/booklists/:booklistId/items` | Application role and verified parent owner, 201 with owner item. Nonowner or missing parent 404. An overlapping/locked owner mutation may receive 409. |
| DELETE `/api/booklists/:booklistId` | Application role and verified parent owner, 204 with no body. Nonowner or missing parent 404. An overlapping/locked owner mutation may receive 409. |
| GET `/api/health` and `/api/booklists/health` | Existing anonymous probes. Literal route takes precedence over the public owner parameter. |

## 8. Mixed-access authentication and projections

Only the item read uses the optional guard. An absent Authorization header permits anonymous public access. A present header, including an empty or malformed one, goes through the unchanged strict JWT guard and fails with 401 when invalid. A valid role-less token or a verified token with malformed role claims has public access only. The same application-role validation is shared with the existing role guard.

The service checks the parent before loading children and rechecks parent entitlement before returning the result. Item reads use `Cache-Control: private, no-store` for both public and owner projections. The owner list route and owner creation responses also use this policy. Public collections always have a fixed caller-independent projection.

Booklist summaries allow `id`, `name`, `description`, optional `coverUrl`, optional `ownerUsername`, `totalItems` and `visibility`. Owners can see all their verified visibility values. The public list reference is the serialized list ID and has no sharing authority. Public items allow only `bookId` and `position`. Owner items add optional `notes`. Persistence metadata, legacy actor fields, stable subjects and publication/lock fields are not serialized.

## 9. Mutation authorization and consistency

Item insertion and deletion first atomically reserve the parent through a predicate containing list ID, exact scalar `ownerSubject` and absence of `mutationLock`. Missing/nonowned or unresolved parents never reach a child operation. There is no administrator bypass. Insertion writes the child under the canonical parent ID and uses the same subject and lock to increment its count and release the lock in one parent update. Deletion removes children only after the reservation succeeds and deletes the parent using the subject and lock predicate. Matching the lock also prevents an overlapping application write from releasing another operation's reservation.

Standalone MongoDB cannot provide an atomic transaction across these collections. If a process stops or a downstream write fails after acquiring the lock, the incomplete list may retain a child, stale count or partially deleted children. The locked parent is concealed and competing writes cannot continue automatically. There is no lease expiry that could let a stale request race a replacement. Recovery requires authorized reconciliation of actual parent/item state in 3.8. The implementation does not guarantee a transactionally consistent snapshot for reads that overlap a completed authorized write. All active Booklists writers must use the same lock protocol during cutover. Old and new processes must not write concurrently.

## 10. Routing, frontend and messaging

The Booklists feature module owns the controller, service, Mongoose models and guard dependencies. The API module imports it without registering a second controller. The static service health path precedes the public parameter route. If a reader has handle `health`, their public lists remain discoverable by search. A distinct public owner path for that handle would require a routing contract decision.

The frontend uses the signed-in owner collection for management and the public owner route for profile browsing. It refreshes bearer credentials for owner item reads and uses anonymous public item requests for public views. Controls follow the owner-scoped response. The form defaults to private and explains that unlisted is owner-only until sharing links exist. The response helper handles 204 without JSON parsing and maps authorization/not-found errors for Booklists. Vite, the Nginx template and Helm ingress route the new exact owner path to Booklists. Deployed TLS requirements remain in effect. Cluster verification and deployment are deferred.

Booklists no longer reads Social-owned follow data or publishes follower updates. Even confirmed public lists do not emit follower events in this milestone. Authorized event handling depends on the Phase 4 design and the 3.7 service boundary. The change does not grant private or unlisted lists any public activity path.

## 11. Finding and scenario traceability

| Finding | Implemented result and representative tests |
|---|---|
| AUTHZ-001 | Public predicates and safe summaries, owner collections separate. AZT-041–043, 049–051, 078, 089. |
| AUTHZ-002 | Parent check, mixed strict auth, concealed reads, owner notes and no-store. AZT-007, 044–046, 087, 089–090. |
| AUTHZ-003 | Subject-qualified reservation, insertion and deletion, no denied side effects. AZT-052–055. |
| AUTHZ-019 | Single controller registration and static health precedence tested through the API module. AZT-072. |
| AUTHZ-016 | Booklists-specific subject ownership and item attribution foundation. AZT-077–078 and 089. Global migration remains deferred. |

The HTTP tests use actual guards, a local signing-key fixture, the real Booklists API module and service with substituted database providers. They check separate Alice, Bob and admin subjects, including rename/reuse and role rejection. Persistence tests assert owner-qualified queries, private response projections, no child lookup on a denied parent, no unauthorized writes and failure lock behavior. The optional MongoDB suite accepts only an explicit loopback port and creates a randomly named disposable database. It exercises real Mongoose queries and competing writes with synthetic records. Do not point that option at an application fixture environment.

## 12. Manual acceptance results — 2026-12-06

Acceptance testing used the local application and direct requests to the local Booklists API with disposable test booklists.

### Stage A — Owner functionality (8/8 passed)

- The Booklists page loaded, and new booklists defaulted to private.
- The owner created private, public and unlisted booklists and added a book to each.
- Owner access persisted after refresh.
- The unlisted view explained that share-link functionality is pending.

### Stage B — Cross-account isolation (9/9 passed)

- A second ordinary account authenticated. Its owner collection excluded the original owner's booklists.
- Reader search found the original owner. Their profile showed the public booklist and concealed the private and unlisted booklists.
- The nonowner could read public items and saw no management or deletion controls.
- The previous account's private booklist data was no longer visible after switching accounts.

### Stage C — Administrator browser verification

Administrator authentication succeeded. The existing placeholder administrator dashboard replaces the normal reader interface, so administrator Booklists UI checks were incomplete. Stage D.5 verified cross-account authorization directly through the backend. Administrator-owned creation and deletion remain unverified in manual testing.

### Stage D — Direct local API verification

Status codes for item reads are ordered **private / public / unlisted**.

| Check | Caller | Operation | Verified result |
|---|---|---|---|
| D.1 | Anonymous | GET `/api/booklists/:booklistId/items` | 404 / 200 / 404 |
| D.2 | Invalid bearer | GET public booklist items | 401 |
| D.2 | Anonymous | GET `/api/me/booklists` | 401 |
| D.3 | Anonymous | GET `/api/booklists/:ownerId` | Returned only the explicitly public booklist, with restricted public response fields |
| D.4 | Ordinary nonowner | GET `/api/me/booklists` | 200 with an empty collection |
| D.4 | Ordinary nonowner | GET `/api/booklists/:booklistId/items` | 404 / 200 / 404 |
| D.4 | Ordinary nonowner | POST `/api/booklists/:booklistId/items` | 404 for all three visibility types |
| D.4 | Ordinary nonowner | DELETE `/api/booklists/:booklistId` | 404 for all three visibility types |
| D.5 | Realm administrator | GET `/api/me/booklists` | 200 with an empty collection |
| D.5 | Realm administrator | GET `/api/booklists/:booklistId/items` | 404 / 200 / 404 |
| D.5 | Realm administrator | POST `/api/booklists/:booklistId/items` | 404 for all three visibility types |
| D.5 | Realm administrator | DELETE `/api/booklists/:booklistId` | 404 for all three visibility types |

For D.4, an initial malformed copied token returned 401. Authentication succeeded with a correctly copied fresh token. Only requests made after successful authentication count as ordinary nonowner authorization evidence. For D.5, a real local Keycloak account with the realm `admin` role authenticated successfully.

### Stage E — General regression checks (11/11 passed)

- After the unauthorized mutation attempts, all three original disposable booklists remained intact with exactly one book each. No unauthorized test items were created.
- The personal feed, personal shelf, friends and notifications pages loaded.
- Public reader and booklist search worked.
- The owner successfully deleted an owned disposable booklist. It disappeared without frontend errors.
- No unexpected HTTP errors were observed during normal application use.

### Repeatable browser and API checklist

Run this checklist only on synthetic local accounts. The steps include reproducibility checks beyond the observations recorded above.

1. Sign in as Alice and open Booklists. Confirm the request is `GET /api/me/booklists` and the create form defaults to Private. Save one private list and explicitly create one public and one unlisted list.
2. On the owner screen, open each list and add a book. Verify the items request is authenticated and remains available across navigation. Confirm the unlisted detail explains that sharing links are pending.
3. Open Alice's public profile collection and expand the public list. Inspect that only the public list and the public item projection load. Repeat public reads without an Authorization header at the API boundary.
4. Sign in as Bob. Confirm the owner screen contains only Bob's lists. Visit Alice's profile and confirm her private and unlisted lists do not appear. Confirm direct item requests for their IDs return the same 404 as an unknown list. In a separate synthetic administrator session, confirm the API gives no owner bypass.
5. Verify an invalid supplied token on a public item request returns 401, and that item and owner collection responses carry `private, no-store`. Verify reopening a public list after the owner view does not display any notes.
6. Delete an Alice-owned disposable list from the owner view. Confirm 204 without a JSON error, disappearance from the list, and eventual 404 for its previous item URL.
7. For a synthetic unresolved legacy fixture only, confirm the older-list notice and that a matching handle never makes the fixture visible or writable. Check both health endpoints at the Booklists service, then repeat owner and public routing through the chosen local proxy.

## 13. Verification results

| Check | Result |
|---|---|
| Focused Booklists authorization, persistence and MongoDB suites | 3 suites passed, 136 tests passed |
| Full backend coverage suite, including isolated MongoDB cases | 15 suites passed, 458 tests passed, 0 failed, 7 TODO |
| Backend TypeScript build and test type check | Passed |
| Frontend production build | Passed |
| Isolated Vite proxy smoke test | Passed. Owner and item paths preserved the Authorization header. Internal paths and near matches missed the proxy. |
| Helm lint and render | Passed. The rendered exact owner route targets Booklists, with internal Booklists routes excluded. |
| Nginx template | Route and upstream checked statically. The Nginx binary was unavailable. |
| Local manual browser and API acceptance | Recorded in section 12. Administrator browser checks were limited to sign-in. Cross-account authorization was verified directly through the local API. |

| Backend coverage | Baseline | This milestone |
|---|---:|---:|
| Statements | 73.72% | 78.21% |
| Branches | 69.46% | 71.92% |
| Functions | 79.47% | 83.82% |
| Lines | 74.45% | 78.67% |

The existing 50% coverage thresholds were met. Both the strict JWT guard and realm-role guard retain 100% in all four metrics. The 91 additional passing tests cover signed HTTP and module behavior, persistence paths and two MongoDB integration cases. Two previously pending Booklists authorization tests were implemented.

Automated MongoDB integration ran against an existing MongoDB 7 image in a temporary loopback-only container with temporary storage. The test selected a unique synthetic database, dropped only that database at teardown and stopped the disposable container. The tests confirmed real query casting and filtering, absence of writes on cross-account denial, and consistent item/count outcomes or conflict under competing add/delete operations. The tests did not establish crash recovery or multi-document transaction guarantees. The automated suite used no application database, live Keycloak account or cluster. The separate manual pass used local Keycloak accounts and disposable booklists.

## 14. Remaining limitations

- Administrator dashboard functionality is deferred.
- Unlisted direct-link sharing is deferred to Phase 3.4.6b.
- Legacy ownership reconciliation remains outstanding.
- Mutation-lock recovery and migration procedures remain outstanding.
- Cross-service workload authentication and remaining data isolation work are deferred.
- Deployed Kubernetes runtime verification has not been performed.
- GitHub CI passed for implementation commit `c0c5f1c`.
