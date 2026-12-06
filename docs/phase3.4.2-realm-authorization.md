# Phase 3.4.2 — Strict realm-role authorization

## Baseline and policy

Work started on `implementation/identity-data` at `8d5174c865a5c124fcb6f3fd8e763516566616b8` with a clean worktree. The previous five commits were `8d5174c`, `649f9ec`, `7cfee40`, `3f925f1` and `c115e61`. The [endpoint matrix](authorization-matrix.md) is the target contract. The [authorization audit](authorization-audit.md) records the pre-remediation state.

Route decorators compose `KeycloakAuthGuard` before `RolesGuard` and attach explicit handler metadata. The role guard preserves handler-over-controller metadata precedence and any-role matching. It accepts exact, case-sensitive application roles from the verified JWT's `realm_access.roles` array. The entire claim must be an array of strings for any role to count. Missing or malformed claims, client role claims and aliases confer no role authority. The original JWT verification, including signature, issuer, audience, required claims and authorized party, is unchanged. Missing or invalid authentication receives 401. A verified caller lacking the required realm role receives 403. Successful authorization proceeds to the route's existing resource checks.

## Route assignments

All paths below are under `/api`. **App** means either realm `user` or realm `admin`. **Admin** means realm `admin`.

| Service | App | Admin |
|---|---|---|
| Users | POST `/profile/image`, GET `/users` | POST `/admin/users/:username/enabled`, DELETE `/admin/users/:username` |
| Reviews | GET `/feed`, `/shelf`, `/recommendations`, `/reviews`. POST `/books/:book/reviews`, `/reviews`, `/reviews/:reviewId/comments`, `/comments/:commentId/replies` | POST `/imports` |
| Social | GET and POST `/friends`, GET `/friends/:friendId/booklists` | — |
| Booklists | POST `/booklists`, POST `/booklists/:booklistId/items`, DELETE `/booklists/:booklistId` | — |
| Notifications | GET `/notifications`, POST `/notifications/:notificationId/read` | — |

The change covers 21 protected operations, including 18 App and 3 Admin operations. Public profile, book detail, discovery and health routes keep their existing access. `GET /api/reviews` remains protected until Phase 3.4.5. The legacy review write keeps its route and now requires an application role.

The catalog import route checks realm admin before input handling. The current RabbitMQ path uses an ordinary channel without publish confirmation and can skip publication. Valid admin requests therefore receive a bounded 503 after validation and no job is enqueued. A successful receipt requires confirmed admission in Phase 4. Queue topology, publishers, consumers and persistence are outside this change. The two account administration routes keep their existing success responses pending their workflow changes in Phase 3.4.4.

`apps/frontend/src/App.jsx` uses the active Keycloak adapter token's parsed realm role claim for admin display. It requires a string array and exact `admin`. The application has no import submission control. The role display is a usability check and the API remains authoritative.

## Changed files

| Area | Files and purpose |
|---|---|
| Shared guards | `apps/backend/src/auth/realm-roles.ts`, `roles.decorator.ts` and `roles.guard.ts`: central role metadata, explicit composed decorators and validated realm role evaluation. |
| Users | `apps/backend/src/apps/users/users.controller.ts`: apply ordinary and admin policies. The existing module already provides both guards. |
| Reviews | `apps/backend/src/apps/reviews/reviews.controller.ts` and `reviews.module.ts`: apply app/admin policies, register the role guard and return 503 for imports without admission. |
| Social | `apps/backend/src/apps/social/social.controller.ts` and `social.module.ts`: apply app policies and register the role guard. |
| Booklists | `apps/backend/src/booklists/booklists.controller.ts`, `apps/backend/src/booklists/booklists.module.ts` and `apps/backend/src/apps/booklists/booklists.module.ts`: apply app policies and provide guards at both existing controller registrations. |
| Notifications | `apps/backend/src/apps/notifications/notifications.controller.ts` and `notifications.module.ts`: apply app policies and register the role guard. |
| Frontend | `apps/frontend/src/App.jsx`: align administrative display with exact realm admin. |
| Regression tests | `apps/backend/test/auth.spec.ts`, `endpoints.spec.ts` and `controller-branches.spec.ts`: role policy units, signed-token HTTP guard composition, route and side-effect assertions, and import availability. |
| Documentation | `docs/keycloak-configuration.md` and this implementation record. |

## Traceability and remaining work

- **AUTHZ-005:** The client-role substitution path is closed in the API and frontend. AZT-003 through AZT-006 cover role membership, malformed claim handling, metadata precedence and client-only denial.
- **AUTHZ-015:** Catalog imports now have a strict realm-admin gate and fail closed pending queue admission. AZT-037 is covered for authentication, role, input and availability responses. AZT-036's successful admitted job is pending Phase 4. Published review projections and personalized feed, shelf and recommendation policies remain separate work.
- **AUTHZ-016:** The role prerequisite is enforced across protected services. AZT-001 through AZT-005 cover the relevant guard and request behavior. Stable subject ownership, legacy record migration and actual resource-level access controls remain in their assigned phases.
- The High Booklists findings (AUTHZ-001 through AUTHZ-003) remain open for 3.4.6a. The unauthenticated internal notification writer (AUTHZ-010) remains open for 3.4.8a.
- DEC-AUTHZ-05, DEC-AUTHZ-06 and DEC-AUTHZ-08 are reflected in the caller role gates. Protected administrative targets, effective target role resolution and real Keycloak write-grant verification remain in 3.4.4. Workload authorization and deployed infrastructure verification remain deferred.

## Verification

| Check | Result |
|---|---|
| Focused auth, cryptographic JWT, HTTP endpoint and controller tests | 4 suites passed, 184 tests passed |
| Backend `npm run build` | Passed |
| Backend `npm run test:cov` | 13 suites passed, 367 tests passed, 0 failed, 9 TODO |
| Frontend `npm run build` | Passed |

| Backend coverage | Result |
|---|---:|
| Statements | 73.72% |
| Branches | 69.46% |
| Functions | 79.47% |
| Lines | 74.45% |

All four metrics exceed the existing 50% coverage thresholds, satisfying the REQ5 coverage gate. Both JWT and role guards report 100% in all four metrics. The HTTP suite uses production guards, signed synthetic RS256 tokens, a loopback JWKS fixture and mocked service dependencies. It covers authorization across all five services, all three realm-admin routes, representative public reads and health checks, and denied operations with no protected dependency calls. Loopback permission was needed for the HTTP and cryptographic tests. The frontend verification consisted of source inspection and the production build. A browser session and live Keycloak, database, broker and cluster checks were outside this verification.
