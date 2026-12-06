# Phase 3.4.8a — Remove the unauthenticated notification writer

## Starting baseline

The repository started on `implementation/identity-data` at `c0c5f1cf179827a4fc264dbd43a98360a62142ab` (Secure booklist ownership and visibility authorization), with a clean worktree. The prior milestone's [local acceptance record](phase3.4.6a-booklists-authorization.md) and its subsequently passing GitHub CI were the starting baseline.

## AUTHZ-010 and dependencies

The [pre-remediation audit](authorization-audit.md#authz-010--internal-notification-write-accepts-unauthenticated-callers) identified that any caller able to reach the Notifications service could submit a shape-valid request to `POST /api/internal/notifications`. The caller controlled the recipient, actor, message and resource references. The route could persist forged unread notifications without establishing caller identity or authority. The configured public proxies had no forwarding rule for this path, but direct service reachability was sufficient.

The controller was the only production caller of `NotificationsService.create`. Its API JSON schema was referenced only by the controller and schema contract tests. The browser requests the recipient collection. Vite, the Nginx template and Kubernetes ingress forward the existing notification read and operational paths without forwarding the former internal writer. Swagger generates operations from mounted controllers and had no separate declaration to update. The historical audit and [approved matrix](authorization-matrix.md) retain their original references.

The current queue handlers validate, log and acknowledge messages. They do not call the removed route or persist notifications. No active feature depends on the HTTP writer. DEC-AUTHZ-09 requires its removal and leaves trusted event-driven notification persistence to Phase 4.

## Resulting HTTP contract

| Operation on Notifications | Result |
|---|---|
| POST `/api/internal/notifications` | Unregistered. Returns 404 directly from the service regardless of credentials, with no notification insert or update. |
| GET `/api/notifications` | Existing JWT and realm `user` or `admin` checks. Lists the caller's own recipient records. |
| POST `/api/notifications/:notificationId/read` | Existing JWT and realm-role checks and 201 success response. Update matches both notification ID and caller's recipient identity. Missing and other-recipient records return 404, including for nonrecipient administrators. |
| GET `/api/health`, GET `/api/notifications/health` | Existing unauthenticated probes. |

The controller no longer registers a creation method or references its request DTO or validator. The retired HTTP request schema and its contract cases were removed. The persisted notification schema, service methods, role guards and routing configurations are unchanged. `NotificationsService.create` remains an internal persistence primitive for future trusted consumers. It has no production HTTP entry point and is still exercised by a persistence unit test.

## Regression scope

- **AZT-069:** Exercise the removed path on the real Notifications API module and check that all tested credential contexts receive 404 without a database write.
- **AZT-001–004 and AZT-065, 067–068:** Regress the current recipient list and mark-read contract, including invalid/missing authentication, insufficient role and cross-recipient denial. Signed synthetic JWTs exercise the real guards. Model providers are substituted.
- **AZT-072:** Verify both Notifications health probes. Check the generated OpenAPI definition for the absence of the removed operation and continued presence of the retained operations.
- **AZT-070–071:** Deferred to Phase 4. This phase implements no consumer, producer authorization, durable delivery or idempotent event processing.

## Remaining work

Future consumers must authenticate producers at the broker boundary, validate event contracts, derive actors and recipients from authoritative domain data, and persist idempotently before acknowledgement. There is no HTTP fallback.

- Recipient ownership still uses verified username claims. Stable subject migration remains deferred.
- Successful mark-as-read still returns HTTP 201. The matrix's target HTTP 200 response is assigned to Phase 3.4.8b.
- The frontend's visual read-state indication remains unverified. Phase 3.4.8b will investigate it and make any necessary UI changes.
- Trusted event consumers are deferred to Phase 4. Workload authentication and database isolation remain deferred.
- Kubernetes runtime verification is deferred, and GitHub CI for this milestone remains pending.

## Manual acceptance — December 6, 2026

### Stage A — Local service and dependency verification

The application restarted successfully, and all five backend services and the frontend were operational. Both Notifications health endpoints returned HTTP 200. The live Notifications OpenAPI definition contained only the retained listing, mark-as-read and health operations. Source inspection confirmed that the internal persistence method remains available without an identified active HTTP caller and that mark-as-read matches both notification ID and recipient username.

### Stage B — Retired HTTP endpoint

Anonymous, ordinary user and realm administrator requests to `POST /api/internal/notifications` all returned the unregistered-route HTTP 404 response. Both authenticated sessions received HTTP 200 from `GET /api/notifications`. The administrator session's token had the realm `admin` role.

### Stage C — Database verification

The retired endpoint requests used a unique synthetic marker. Direct inspection of the local Notifications database found zero unauthorized documents matching it. Two disposable unread notification fixtures were then inserted directly into local MongoDB for recipient-authorization testing.

### Stage D — Recipient authorization

- Anonymous requests and invalid bearer authentication returned 401 for both listing and mark-as-read.
- Listing returned 200 for the ordinary user and administrator. Each received only their own fixture.
- The ordinary user's attempt to mark the administrator's notification read and the administrator's attempt to mark the ordinary user's notification read both returned 404. MongoDB confirmed both fixtures remained unread.
- The ordinary user marked their own notification read and repeated the request. Both responses returned 201 with `read: true`, and MongoDB confirmed only that recipient's fixture changed.
- The administrator marked their own fixture read and received 201. Final MongoDB inspection confirmed both authorized updates persisted.

### Stage E — Frontend regression verification (10/11 verified)

Ordinary account sign-in, notification listing, recipient isolation, the personal feed, shelf, Booklists and friends worked. Normal application use produced no unexpected HTTP errors. After a refresh, the browser Network response showed `read: true`.

The visual read-state indication remains unverified. A targeted search in `App.jsx` found no explicit matching read-state handling. This suggests an existing UI limitation. A regression was not established.

### Stage F — Fixture cleanup

Exactly two matching synthetic fixtures existed before cleanup. Deletion was restricted by the exact document IDs, recipient usernames, actor and message. Exactly two documents were deleted, and zero matching fixtures remained. A final frontend refresh confirmed the synthetic notification disappeared without errors.

### Independent source-code review

The review passed without blocking findings. It covered the actual Notifications API module and signed JWT tests. The automated HTTP tests substitute database providers. The separate manual pass verified recipient authorization and persistence against real local MongoDB with disposable fixtures.

## Safe manual runtime verification

Use a disposable local Notifications database, synthetic identities and a local Notifications service. Check the service directly so an ingress rule cannot mask an accidentally registered handler. Use existing fixture notifications, or seed them through an approved offline fixture mechanism. Keep tokens out of command history, output and the repository.

1. With an inert synthetic payload, submit the retired POST directly to Notifications as an anonymous visitor, an ordinary signed-in user and a realm administrator. Each request should return 404. Compare the synthetic fixture records before and after to verify that there was no insert or update.
2. Confirm an anonymous or invalid-token request to each retained protected operation returns 401. Confirm a signed-in recipient sees their own records and can mark their own fixture read. Confirm a different recipient and a nonrecipient realm administrator receive 404 for that fixture's mark-read request and leave it unchanged.
3. Check both direct health routes for 200 and inspect the local generated OpenAPI definition for the retained operations and absence of the former POST. Inspect the local proxy routes for public access to the retained endpoints and no forwarding path for the retired writer.

## Verification results

| Check | Result |
|---|---|
| Focused signed-JWT HTTP regression | 2 suites passed, 98 tests passed, including 17 new Notifications API tests |
| Focused controller, persistence and contract regression | 3 suites passed, 157 tests passed, 3 TODO |
| Full backend suite with coverage | 15 suites passed, 1 skipped. 469 tests passed, 0 failed, 2 skipped, 7 TODO |
| Backend TypeScript build and test type check | Passed |
| Frontend production build | Passed |
| Generated OpenAPI | Verified through the actual Notifications API module. No internal writer path and no other notification POST besides mark-read. |
| Proxy and ingress review | Browser, Vite, Nginx template and rendered Helm ingress have no forwarding or client call for the retired route. Helm lint and rendering passed. No deployment configuration changed. |
| Git whitespace checks | Passed |

| Backend coverage | Previous milestone | This milestone |
|---|---:|---:|
| Statements | 78.21% | 79.90% |
| Branches | 71.92% | 72.08% |
| Functions | 83.82% | 84.72% |
| Lines | 78.67% | 80.23% |

All coverage metrics increased. The previous run passed 458 tests including the two opt-in Booklists MongoDB integration cases. This run added 17 Notifications HTTP tests, retired four assertions tied to the obsolete request schema, and skipped the two optional MongoDB cases. The new tests exercise the real guards and service with synthetic JWTs and substituted Mongoose providers. The automated run used no live database. The separate manual pass used and removed only the two disposable fixtures described above.

## Changed files

- `apps/backend/src/apps/notifications/notifications.controller.ts` removes the writer, its request DTO and validation import.
- `apps/backend/schemas/api/create-notification-request.schema.json` is deleted with the retired HTTP contract.
- `apps/backend/test/contracts.spec.ts` drops only cases specific to the retired schema.
- `apps/backend/test/notifications-authorization.spec.ts` adds the API module and OpenAPI regressions.
- `docs/phase3.4.8a-notification-writer-removal.md` records the decision, verification and manual acceptance steps.
