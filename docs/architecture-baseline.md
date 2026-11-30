# Socialbook — Architecture and Data Policy Baseline

Date: 2026-11-30

Status: Target design, pending implementation verification.

## 1. C4 changes

- Level 1: Retain visitors, authenticated users, administrators and Keycloak.
- Level 2: Retain Users, Reviews, Social, Booklists and Notifications as independently deployable services.
- Level 2: Introduce RabbitMQ and five isolated logical MongoDB databases.
- Level 3: Implement Catalog and Recommendations as distinct modules within Reviews.
- Level 3: Establish service-owned repositories, authentication guards, event publishers and service-specific consumers.
- Deployment: Retain Helm, K3s, Traefik, cert-manager, Argo CD, Prometheus and Grafana.
- Security: Enforce TLS on necessary deployed application communication paths.

Final C4 diagrams must reflect the implemented and deployed release.

## 2. First vertical workflow

Event: review.created

Scenario:

1. Bob submits a new review of Dune with a rating of 4/5.
2. Reviews validates authentication, ownership, catalog reference and input.
3. Reviews atomically persists the review and pending event.
4. The event is published to RabbitMQ with confirmed routing.
5. Social consumes the event and persists an activity idempotently.
6. Alice follows Bob and sees the new activity through automatic frontend polling.
7. Carol does not follow Bob and does not receive the activity.

Notifications and Booklists are not required for this initial workflow.

### Acceptance criteria

- Valid review creation returns HTTP 201.
- Unauthenticated review creation is rejected.
- Invalid ratings and nonexistent book references are rejected.
- Review authorship is derived from the authenticated JWT subject.
- Reviews and activities survive service restarts.
- Eligible followers receive the activity.
- Unrelated users do not receive the activity.
- Duplicate event delivery does not create duplicate activities.
- Broker and Social outages do not silently lose committed events.

## 3. Data ownership

| Service | Authoritative data |
|---|---|
| Users | Profiles and preferences |
| Reviews | Books, reviews, comments and review outbox |
| Social | Following relationships and activities |
| Booklists | Personal shelves, history and custom booklists |
| Notifications | Recipient-specific notifications |
| Keycloak | Identity, credentials, roles and sessions |

Each application service accesses only its own database.

Cross-service data references use stable identifiers. Cross-service communication uses authenticated APIs or RabbitMQ events.

## 4. Visibility

- Catalog metadata and intentionally published reviews are public.
- Public profile responses contain only necessary public attributes.
- Private preferences and personal shelves are owner-only by default.
- Reading activity is shared only according to explicit visibility policy.
- Public booklists are publicly readable.
- Private booklists are owner-only.
- Unlisted booklists are accessible through authorized link access.
- Feeds contain only activities the requesting user is entitled to see.
- Notifications are recipient-only.
- Administrative access is limited to explicitly authorized operations.
- Credentials remain within Keycloak.

## 5. Proposed retention policy

| Data | Retention |
|---|---|
| Profiles | Until account deletion |
| Catalog | While relevant |
| Reviews and comments | Until deletion or account cleanup |
| Shelves, lists and follows | Until deletion or account cleanup |
| Activities | Maximum 90 days |
| Notifications | Maximum 30 days |
| Successfully published outbox records | 7 days |
| Dead-letter messages | 14 days with monitored remediation |
| Application logs | 14 days |
| Backups | 30 days |

Unpublished pending events must remain recoverable until delivery or authorized resolution.

Deletion and visibility changes must take precedence over ordinary retention limits. Delayed or replayed events must not recreate deleted or unauthorized data.

Backup restoration must account for completed deletion requests.

These retention periods are proposed engineering policies, subject to team review. They are not a claim of GDPR compliance.

## 6. Outstanding infrastructure verification

Live K3s verification is deferred because authorized SSH access is currently unavailable.

Verify the target cluster, repository, registry access, hostnames, storage, platform installation methods and strict TLS feasibility during Phase 2.

## 7. Implementation references

- Req1_27.md
- newarchitecture.md
- docs/git-baseline.md
- docs/data-baseline.md

This document defines the intended implementation, not evidence that the implementation is complete.
