# Phase 1 - Testing and Continuous Integration

## 1. Objective

Establish a reproducible automated testing baseline for
Socialbook before implementing the remaining architectural
and functional changes.

Relevant requirements: REQ5, REQ6, REQ7, REQ10 and REQ16.

## 2. Testing technologies

- Jest
- ts-jest
- Supertest
- NestJS Testing
- GitHub Actions
- Istanbul coverage reporting

## 3. Reproducing the results

From the repository root:

    cd apps/backend
    npm ci
    npm test
    npm run test:cov
    node scripts/service-coverage.cjs
    npm run build

For the frontend:

    cd apps/frontend
    npm ci
    npm run build

Coverage reports are generated in apps/backend/coverage/.

## 4. Verified local baseline

Date: 2026-12-05

- Test suites: 11 passed
- Executable tests: 274 passed
- Failed tests: 0
- Pending TODO tests: 9

| Metric | Covered | Total | Coverage |
|---|---:|---:|---:|
| Statements | 927 | 1351 | 68.61% |
| Branches | 293 | 501 | 58.48% |
| Functions | 141 | 198 | 71.21% |
| Lines | 841 | 1220 | 68.93% |

Jest enforces a global minimum of 50% for statements,
branches, functions and lines.

All executable backend TypeScript source is included in
the coverage calculation, including untested source files.

## 5. Service-level coverage

Inclusive coverage includes shared source dependencies.

| Service | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| Users | 56.29% | 36.06% | 53.33% | 55.48% |
| Reviews | 82.69% | 73.81% | 87.85% | 85.01% |
| Social | 76.92% | 61.54% | 70.59% | 78.13% |
| Booklists | 81.17% | 81.01% | 83.58% | 82.70% |
| Notifications | 80.93% | 80.56% | 78.13% | 82.20% |

Exclusive coverage includes source files reachable from
only one service entry point.

| Service | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| Users | 42.51% | 28.74% | 40.48% | 40.07% |
| Reviews | 76.67% | 68.79% | 84.13% | 78.59% |
| Social | 52.86% | 42.11% | 36.36% | 52.38% |
| Booklists | 70.19% | 80.95% | 63.64% | 70.07% |
| Notifications | 63.64% | 75.00% | 63.64% | 63.16% |

The service report attributes cumulative test coverage
to source files using static dependency analysis.
It does not represent isolated deployment testing.

Further Users and Social coverage is required.

## 6. Endpoint failure tests

| Service | Passing failure tests |
|---|---:|
| Users | 4 |
| Reviews | 3 |
| Social | 3 |
| Booklists | 3 |
| Notifications | 3 |
| Total | 16 |

Five additional HTTP success tests are included.

The endpoint tests exercise real NestJS routing,
controllers, authentication guards and validation.

External dependencies, database services and JWT
verification are mocked where appropriate.

The numerical minimum of two endpoint failure cases
per application microservice is satisfied.

## 7. Contract testing

Production JSON schema files are tested for valid payloads,
missing required fields and invalid values.

Tested contracts:

- Create notification request
- Review created
- Review commented
- Booklist updated
- Import requested

RabbitMQ tests verify routing keys, queue bindings,
payload validation and invalid message handling using
a mocked broker.

Live broker delivery and business processing are not
demonstrated by these tests.

## 8. Continuous integration

The CI workflow:

- Installs dependencies using npm ci.
- Runs backend tests and enforces coverage thresholds.
- Generates global and service-level coverage reports.
- Builds the backend and frontend.
- Uploads coverage reports as workflow artifacts.
- Runs on implementation branches and pull requests.

The Docker publishing workflow depends on successful CI.

Remote GitHub Actions verification is pending at the
time of recording this local baseline.

## 9. Docker verification

Both backend and frontend images were built successfully.

The backend image contains:

- All five compiled service entry points.
- Production dependencies.
- API and event schemas.

The frontend image contains:

- Compiled frontend assets.
- nginx configuration template.

Container packaging has been verified locally.
Full runtime and Kubernetes verification remain pending.

## 10. Security improvements

- Removed a duplicate MongoDB username index declaration
  while preserving uniqueness.
- Removed hardcoded RabbitMQ fallback credentials.
- Updated Mongoose to 8.24.12.
- Changed Docker dependency installation to npm ci.

Last recorded npm audit results:

| Scope | Moderate | High |
|---|---:|---:|
| Backend production dependencies | 4 | 6 |
| Backend all dependencies | 24 | 6 |
| Frontend production dependencies | 0 | 0 |
| Frontend all dependencies | 1 | 1 |

Remaining vulnerabilities require remediation before
production release.

Previously committed credentials must be rotated if valid.

## 11. Remaining regression tests

Nine TODO tests track known implementation gaps:

1. Reject non-owner booklist item additions.
2. Enforce private booklist access control.
3. Persist and isolate shelf state per user.
4. Reject replies linked to a different review.
5. Recover persisted events after broker failure.
6. Block unsafe cover-fetch destinations and redirects.
7. Reject explicit null for non-nullable schema properties.
8. Confirm broker delivery and recover from failures.
9. Acknowledge messages after durable business processing.

These TODOs are not counted as passing tests.

## 12. Remaining verification

- Improve Users and Social service coverage.
- Target at least 60% coverage overall and per service.
- Test real MongoDB ownership enforcement.
- Test real Keycloak JWT signature verification.
- Test RabbitMQ delivery and consumer processing.
- Complete dependency security remediation.
- Complete OpenAPI and AsyncAPI documentation.
- Verify Kubernetes deployment, TLS and monitoring.
- Verify GitHub Actions execution.

Passing the local test suite does not establish that all
course requirements or production security requirements
have been satisfied.
