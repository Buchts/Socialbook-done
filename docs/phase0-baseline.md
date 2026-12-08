# Phase 0 — Baseline and scope verification

**Course:** M7011E — Design of Dynamic Web Systems  
**Project:** Socialbook  
**Date:** 2026-12-08  
**Status:** Local technical verification complete; external coordination pending.

## 1. Repository baseline

- Repository: `Buchts/Socialbook-done`
- Branch: `implementation/upstream-refresh`
- Original baseline: `dab9aba501f81339f5bf63a6c38852ce0a1c1293`
- CI configuration commit: `5a3523daca5c5f5d875bb3f2102823ee305f588f`

The previous implementation is preserved in separate Git branches. The updated upstream implementation is the active development baseline.

## 2. Local development environment

- Linux Mint 22.3, x86-64
- Node.js 20.20.2
- npm 10.8.2
- Docker Engine 29.10.1
- Docker Compose 5.8.1
- Helm 3.22.1
- kubectl 1.37.2

The application runs under the isolated Docker Compose project `socialbook-latest`. Previous development containers and database volumes have been preserved.

## 3. Verification results

| Verification | Result |
|---|---|
| Backend dependency installation | PASS |
| Backend TypeScript compilation | PASS |
| Backend test suites | 14/14 passed |
| Backend tests | 110/110 passed |
| Frontend dependency installation | PASS |
| Frontend production build | PASS |
| Helm chart validation | 12/12 passed |
| Compose configuration validation | PASS |
| Docker Compose startup | 9/9 containers started |
| Integration smoke test | PASS |
| Manual browser verification | 10/10 checks passed |
| Browser developer console | No unexpected errors observed |
| GitHub CI | PASS, user verified |

### Backend coverage

| Metric | Result | Threshold |
|---|---:|---:|
| Statements | 66.99% | 50% |
| Branches | 58.04% | 50% |
| Functions | 67.72% | 50% |
| Lines | 68.02% | 50% |

All configured global coverage thresholds passed.

### Integration verification

The Compose smoke test verified frontend availability, five API services, identity, persistence, asynchronous notification delivery and internal service communication.

### CI configuration

CI now runs on pushes to `implementation/**`, in addition to the existing branch triggers.

Image publishing remains restricted to the existing main-branch workflow.

CI run: [INSERT SUCCESSFUL RUN URL]

## 4. Known baseline limitations

- Backend npm audit reported 24 moderate and 6 high-severity findings.
- Backend runtime-only dependencies reported 4 moderate and 6 high-severity findings.
- Frontend npm audit reported 1 moderate and 1 high-severity finding.
- Node.js 20 requires lifecycle and upgrade assessment.
- Aggregate backend coverage exceeds 50%, but some individual directories fall below that threshold.
- Local MongoDB authentication and TLS are disabled.
- Local Compose verification does not establish production security or Kubernetes compliance.
- Authentication, account ownership, authorization and privacy issues remain in the implementation backlog.
- Helm was locally validated with version 3.22.1; CI uses version 3.17.3.

## 5. Requirements status

| Requirement | Baseline assessment |
|---|---|
| REQ1 | Instructor approval and approved scope evidence pending |
| REQ5 | Global backend coverage threshold verified |
| REQ6 | CI verified; production GitOps verification pending |
| REQ7 | Existing endpoint failure tests pass; regression testing required after changes |
| REQ12 | Helm validation passed; live Kubernetes verification pending |
| REQ23 | Internal encrypted communication remains incomplete |

## 6. External coordination and blockers

- [ ] Obtain instructor approval reference.
- [ ] Confirm approved proposal and feature scope.
- [ ] Confirm whether a separate catalog service is required.
- [ ] Obtain access to the private course report.
- [ ] Agree on repository, registry, cluster and deployment ownership.
- [ ] Obtain authorized Kubernetes access.
- [ ] Investigate internal TLS and service mesh feasibility.
- [ ] Confirm instructor acceptance of public Let's Encrypt and private internal CA or mesh certificates.
- [ ] Confirm whether REQ5 requires global or individual service coverage.

No production infrastructure changes have been performed during this phase.

## 7. Evidence

Local verification logs are stored outside the repository:

`~/webproject/evidence/phase0-dab9aba/`

- `baseline.txt`
- `backend.txt`
- `frontend.txt`
- `helm.txt`
- `compose.txt`
- `smoke.txt`
- `manual.txt`
- `ci.txt`

## 8. Conclusion

The new Socialbook implementation has a reproducible and functional local development baseline. Development of the outstanding application requirements can proceed while external approval and infrastructure blockers are resolved.

Phase 0 remains open for external coordination and cluster feasibility until those items are resolved or explicitly assigned and deferred.
