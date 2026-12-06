# Phase 3.4.3 — Public profiles and reader discovery authorization

## Starting repository baseline

- Branch: `implementation/identity-data`.
- Starting HEAD: `bb28fb62dd196b6db3c92cb5d79c2227159c9925` (Improve booklist authorization verification documentation).
- Initial working tree: clean. The only change since `02b0364` was the Booklists verification record.
- Authority: [authorization matrix](authorization-matrix.md), especially DEC-AUTHZ-01 and DEC-AUTHZ-05, the actor, identity and visibility rules, and the Users endpoint and public projection contracts. Evidence and operational context come from the [authorization audit](authorization-audit.md), [realm-authorization record](phase3.4.2-realm-authorization.md), [Booklists record](phase3.4.6a-booklists-authorization.md), [Notifications record](phase3.4.8a-notification-writer-removal.md), [Keycloak configuration](keycloak-configuration.md), [architecture](architecture-baseline.md), [data baseline](data-baseline.md), [local development](local-development.md), [testing baseline](phase1-testing.md) and [repository README](../README.md).

## Original vulnerabilities

- **AUTHZ-004:** Public profile lookup resolved an exact handle but trusted the first returned row and exposed email, legal names and raw provider attributes. Discovery used Keycloak's multi-field `search` parameter, making private names and email addresses matchable, and returned ID, username, legal names and email.
- **AUTHZ-013:** The public profile handler copied raw provider diagnostics into its response. The old search handler could throw raw dependency errors and treated some malformed responses as empty arrays. The provider requests lacked an explicit public-operation deadline or response size cap.
- **AUTHZ-016:** Profile reads and image upserts used mutable usernames. A renamed or recycled username could select the same MongoDB record.
- **AUTHZ-017:** A combined frontend promise caused one search failure to suppress the other branch. Results were closely tied to the query lifecycle, with no explicit session identity key. Search also treated some failures as empty results and displayed provider-derived identity fields. These source defects do not establish which request caused the historical browser HTTP 500.

## Implementation and security-sensitive decisions

### Public projection and identity

All three endpoint responses use an explicit serializer. `username` comes from the authoritative provider record. The optional `displayName` comes only from the deliberately public `publicDisplayName` field of a verified subject profile. This phase adds no UI or provider write for that field. Image URLs are read from the same subject profile and revalidated before disclosure. Absent or unsuitable optional fields are omitted. Legal names, email, arbitrary attributes, credentials, provider IDs, roles, and persistence or ownership metadata are excluded.

The image route uses the JWT subject verified under the configured realm issuer, re-resolves that exact account, and qualifies its MongoDB write by `ownerSubject`. The unique immutable subject index must initialize before an upsert. If concurrent first writes collide on that index, the service retries the update for the same subject without upsert. The update sets only `imageUrl`. It performs no Keycloak mutation. A missing, different or ineligible provider identity cannot authorize a write, including for administrators.

Use the new `subject_profiles` collection alongside the existing username-keyed `profiles` collection. This preserves the old rows and their unique username index without requiring an index replacement or assuming that a current username identifies the historical owner. Legacy images remain concealed until approved reconciliation. The current binding assumes the single configured realm and matching Keycloak user ID and JWT subject. A future issuer or subject mapping change requires an explicit migration. Global identity adoption is Phase 3.5. Legacy reconciliation is Phase 3.8.

### Eligibility and bounded matching

Keycloak 23's username-filtered list can include service accounts, and absence of a linked-service marker in a brief user representation is insufficient to classify a record. Its unfiltered JPA directory path excludes provider-linked service accounts. Broad targeted `search` can exclude service accounts, but it also matches private names/email. A capped broad candidate list could displace a public match based on a private field. The implementation therefore makes one bounded internal brief-directory read per nonempty lookup/search and applies the public match locally, independently of private fields. It exposes no directory pagination or empty-query enumeration. The tradeoff is that a deployment with more than 500 returned directory entries receives controlled HTTP 503 rather than incomplete matches. Confirm scale and any alternative classification mechanism before increasing that limit or onboarding a larger realm. No cache retains an eligibility snapshot. [Keycloak 23 UsersResource](https://raw.githubusercontent.com/keycloak/keycloak/23.0.0/services/src/main/java/org/keycloak/services/resources/admin/UsersResource.java) · [Keycloak 23 JPA provider](https://github.com/keycloak/keycloak/blob/23.0.0/model/jpa/src/main/java/org/keycloak/models/jpa/JpaUserProvider.java#L913-L918)

An eligible reader has a valid provider subject and supported public handle and is explicitly enabled. Exclude service accounts through the provider filter and defensively exclude explicit service-link markers, federation markers and external-storage IDs when present. This policy assumes the configured local Keycloak user store. A custom provider must be reviewed before using this path. Disabled and otherwise concealed accounts use the same public 404 as an unknown handle. There is no separate discoverability opt-in management UI or realm change in this phase.

A handle has at most 64 ASCII characters from letters, digits, dot, underscore and hyphen, including at least one alphanumeric character. Public profile lookup is an exact case-insensitive handle comparison against canonical provider usernames. Discovery accepts one `search` parameter at most, rejects duplicates, unexpected and structured parameters, limits raw decoded input to 64 characters, and trims surrounding whitespace. Missing, empty or whitespace-only searches return an empty array without a provider request. Nonempty search uses case-insensitive substring matching on the supported public username only, then limits the result to 20. No email, legal name or private attribute participates in matching. Duplicate eligible subjects or canonical handles make the provider result invalid.

### Image input and dependency failures

The existing text URL editor supports HTTP and HTTPS URLs up to 2,048 characters. The request accepts only `imageUrl`. Reject objects, arrays, blank or malformed values, embedded credentials, query strings, fragments, whitespace/control characters and unsupported schemes such as data, JavaScript or file. The no-query/fragment rule avoids publishing common signed-link credentials. Use only a deliberately public URL. Rendering occurs in the browser with a no-referrer policy. The backend performs no image fetch or proxying.

A public identity operation shares a three-second deadline across token acquisition and the brief directory call. Each response is capped at 1 MiB. The transport does not follow redirects or emit provider response bodies to clients or public-operation logs. Invalid payloads, ambiguous responses, provider rejection and other failed upstream responses return sanitized 502 (`IDENTITY_PROVIDER_INVALID_RESPONSE`). Timeout, transport failure and provider 408/429/503/504 return sanitized 503 (`IDENTITY_PROVIDER_UNAVAILABLE`). Directory overflow also returns 503. Profile storage errors return sanitized 503 (`PROFILE_STORE_UNAVAILABLE`). Legitimate provider misses remain distinct from all failures.

The existing administrative credential provider needs read access to the bounded brief directory. Existing local lookup grants are documented, but effective local directory access remains pending manual verification. No grant, provider realm or admin account mutation policy changed. Administrative target protections and their separate error handling remain in Phase 3.4.4.

### Frontend

Profiles are requested without authentication and display the approved name or public username, with the approved image if available. Legal names and email from browser token claims no longer populate the UI. Reader navigation uses encoded handles and no provider IDs. Image editing remains a signed-in self operation and checks session continuity across token refresh.

The debounced query dispatches independent reader and booklist branches. A changed query invalidates its revision immediately. Cleanup aborts requests, and publishing/rendering checks current query and session identity, including account change and logout. Slow results cannot replace current results. Each branch can render its success despite an error in the other. Reader 401/403/502/503 feedback is distinct and bounded, and a successful miss has its own empty state. Routing and Booklists access rules are unchanged.

## Before-and-after response projections

Examples below are synthetic.

| Operation | Previous fields and example | Implemented projection |
|---|---|---|
| Public profile | `{ "username": "reader-example", "firstName": "PrivateGiven", "lastName": "PrivateFamily", "email": "reader@example.invalid", "attributes": {"age":["30"]}, "imageUrl": "https://images.example.invalid/avatar.png" }` | `{ "username": "reader-example", "imageUrl": "https://images.example.invalid/avatar.png" }` |
| Reader discovery | `{ "users": [{"id":"synthetic-provider-id","username":"reader-example","firstName":"PrivateGiven","lastName":"PrivateFamily","email":"reader@example.invalid"}] }` | `{ "users": [{"username":"reader-example"}] }` |
| Image update | `{ "ok": true, "profile": {"_id":"synthetic-db-id","username":"reader-example","imageUrl":"https://images.example.invalid/avatar.png"} }` | `{ "username": "reader-example", "imageUrl": "https://images.example.invalid/avatar.png" }` |

A deliberately public display name can add `"displayName": "Public Reader"` to any of the approved profile objects. No provider name is synthesized.

## Updated endpoint contracts

| Endpoint | Access and result | Errors and side effects |
|---|---|---|
| GET `/api/profile/:username` | Public, fixed projection regardless of absent, valid or malformed bearer credentials. HTTP 200 on an eligible handle. | Invalid handle 400, unknown/concealed 404, invalid upstream 502, temporary dependency failure 503. Read only. |
| GET `/api/users?search=...` | Existing strict JWT and realm `user` or `admin`. HTTP 200 and `{"users":[...]}` with the public projection, or `{"users":[]}` on blank search or a genuine miss. | Invalid query 400, missing/invalid JWT 401, missing/insufficient realm role 403, dependency 502/503. No provider query on invalid, empty or authorization-denied input. No write. |
| POST `/api/profile/image` | Strict JWT and realm `user` or `admin`. HTTP 200 with the caller's updated public profile. | Invalid fields/URL 400, missing/invalid JWT 401, missing/insufficient realm role 403, unknown/concealed subject 404, dependency 502/503. Invalid, unauthorized or unresolved requests cannot write a profile or alter a provider account. |

Swagger declares public response schemas, allowed image input with additional properties disabled, status codes and bearer requirements on protected operations. Existing Vite, Nginx and ingress Users mappings cover all three paths.

## Finding and regression traceability

| Finding | Implemented protection and test evidence |
|---|---|
| AUTHZ-004 | Explicit public DTO projection, fixed public access and eligibility. AZT-008, 009, 013 and 091 use signed caller contexts and synthetic provider fields. |
| AUTHZ-013 | Provider response validation, bounded transport and generic errors. AZT-010 and 015 distinguish malformed data, rejection, temporary failure and genuine misses. |
| AUTHZ-016 (profiles) | Subject-qualified reads and writes, unique subject index, no username fallback, and image input allowlist. AZT-011 and 012 use mocked persistence via the real service with signed distinct subjects. Unit tests cover same-subject duplicate-key retry and blocked writes when index initialization fails. |
| AUTHZ-017 | Empty and genuine misses return successful empty results (AZT-014). The native frontend suite tests stale requests, session transitions, independent branches and error feedback (AZT-016/017). The historical HTTP 500 remains unattributed. |

Existing strict JWT, realm-role, Booklists, notification and administrative regressions remain in the full suite. Live Keycloak/MongoDB and browser acceptance for AZT-011 and AZT-013 through AZT-017 remain pending. The automated HTTP tests instantiate the actual Users API module and guards with signed JWTs, substituted Keycloak transport and mocked Mongoose models. Provider unit tests also exercise timeout and response size behavior with substitutes.

## Safe manual acceptance instructions (pending)

Use a separately supervised local environment, explicitly disposable accounts and data, and synthetic identity fields. Keep credentials and bearer tokens out of code, reports and shell history.

1. **Stage A — Service and routing.** Restart the local application. Verify the frontend and all five backend services, both Users health routes, generated Users OpenAPI, and proxy routing for profile, reader discovery and image mutation.
2. **Stage B — Public profiles.** Compare exact response keys anonymously, as an ordinary reader, owner and realm administrator, and with malformed bearer input. Verify an unknown handle and a suitable concealed synthetic account produce the same 404. Confirm no private data appears in Network responses.
3. **Stage C — Reader discovery.** Test an authenticated hit, omitted/empty query and genuine miss. Compare ordinary and realm administrator projections. Check anonymous and invalid credentials and, when available, a disposable valid token with insufficient realm roles. Search synthetic private email/name values and verify no unrelated reader appears.
4. **Stage D — Image ownership.** Update a disposable caller's image with a public fixture URL and refresh. Compare a second account and reject forged owner fields and invalid URLs. Inspect only the isolated test profile records for the exact subject and confirm unrelated data is intact. Restore or remove the synthetic data after review.
5. **Stage E — Provider errors.** On an isolated stub, exercise malformed data and temporary unavailability. Confirm sanitized 502/503 responses and that a real miss is 200 with an empty list. Keep shared services online.
6. **Stage F — Frontend regression.** Browse profiles, try successful and empty reader queries and fast successive queries, and simulate either branch failing independently. Sign out and switch accounts while a request is pending. Verify image editing, feed, shelf, Booklists, friends, Notifications and prior Booklists visibility rules.
7. **Stage G — Cleanup.** Remove only the disposable fixtures explicitly created for this exercise. Verify their exact removal and preserve existing records.

Independent review, supervised manual acceptance and GitHub CI for this milestone are pending. Kubernetes runtime verification, broader identity migration, legacy reconciliation, administrative protections and final Phase 3.4.10 authorization regression remain deferred.

## Automated verification results

| Command or check | Result |
|---|---|
| Backend `npm test -- test/users-authorization.spec.ts test/endpoints.spec.ts test/keycloak-admin.spec.ts test/persistence.spec.ts test/controller-branches.spec.ts test/app.dto.spec.ts` | 6 focused suites passed, 301 tests passed |
| Backend `env -u BOOKLISTS_MONGO_TEST_PORT npm run test:cov` | 16 suites passed, 1 skipped. 565 tests passed, 0 failed, 2 optional MongoDB tests skipped, 7 TODO |
| Backend `npm run build` and `./node_modules/.bin/tsc --noEmit -p tsconfig.spec.json` | Passed |
| Frontend `node test/discovery-search.test.js` and `npm run build` | 12 native Node helper tests passed, production build passed |
| Generated Users OpenAPI | Verified by actual-module HTTP tests, including profile/search projections, image request schema, statuses and bearer metadata |
| API contracts and routing | Backend contract suite passed. Checked Vite and Nginx mappings statically and verified Users routes in local `helm lint deploy/ingress` and `helm template socialbook-ingress deploy/ingress` output. No deployment configuration changed. |
| Git whitespace | `git diff --check` passed. New files checked separately. |

| Backend coverage | Previous milestone | This milestone |
|---|---:|---:|
| Statements | 79.90% | 84.78% |
| Branches | 72.08% | 78.63% |
| Functions | 84.72% | 88.49% |
| Lines | 80.23% | 85.10% |

Coverage increased across all measures. The JWT and realm-role guards retain 100% coverage across all four metrics. The 96 net additional passing backend cases are 65 actual-module Users HTTP cases, 24 provider cases, six persistence cases and one direct controller case. Existing contract assertions were updated where the approved contract changed: username ownership predicates became subject predicates, the image response became the minimal direct projection, and administrative credential checks now use the retained exact administrative lookup rather than the removed broad search method. Relevant authorization assertions remain.

Signed-JWT tests use a synthetic loopback JWKS server. The Users suite substitutes provider transport and MongoDB models. The two optional Booklists MongoDB tests remained disabled. No actual Keycloak, MongoDB, browser or Kubernetes runtime integration was run for this milestone.

## Changed files

| Area | Files |
|---|---|
| Users API and OpenAPI | `apps/backend/src/apps/users/users.controller.ts`; new `apps/backend/src/apps/users/public-users.openapi.ts` |
| Provider boundary | `apps/backend/src/auth/keycloak-admin.service.ts` |
| Public projection and persistence | `apps/backend/src/profiles/profile.schema.ts`, `apps/backend/src/profiles/profiles.service.ts`; new `apps/backend/src/profiles/public-profile.ts` |
| Backend tests | `apps/backend/test/controller-branches.spec.ts`, `apps/backend/test/endpoints.spec.ts`, `apps/backend/test/keycloak-admin.spec.ts`, `apps/backend/test/persistence.spec.ts`; new `apps/backend/test/users-authorization.spec.ts` |
| Frontend | `apps/frontend/src/App.jsx`; new `apps/frontend/src/discovery-search.js`, `apps/frontend/test/discovery-search.test.js` |
| Documentation | New `docs/phase3.4.3-profiles-and-discovery.md` |
