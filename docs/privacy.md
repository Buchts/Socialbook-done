# Security, privacy and ethics

## Security boundaries

- Browser authentication uses Keycloak OIDC and PKCE. The API verifies bearer signatures, the configured issuer and the intended audience. An administrator role guards account moderation. Listing or marking notifications is scoped to the signed-in reader.
- Nest rejects unexpected fields in validated DTOs. Mongo queries use fixed keys and typed or validated inputs. The middleware strips Mongo operator-style keys and dotted keys from incoming objects. Search text is escaped before it becomes a booklist regular expression. Keycloak owns all relational identity writes through its API. SocialBook accepts no SQL expression from a browser.
- React renders review and comment content as escaped text. Keep user text out of raw HTML sinks. Keep ingress HTTPS, review external links, and require HTTPS for externally hosted content in production.
- Booklist reads enforce visibility, and mutations enforce list ownership. A profile response includes email only for the account owner. The users search response omits email. Internal follower, public-booklist and notification endpoints require a service credential.
- The deployment uses Kubernetes Secrets for operational credentials. Environment credentials belong in the operator's secret store. Use access controls and rotate credentials used by older deployments before reusing those environments.

## Data minimization and user control

Account setup asks for username, email, display names, and a password managed by Keycloak. The app does not collect age for new accounts. Public posts and public lists can be read by others. A private booklist is available to its owner. Notification messages carry the actor, recipient, and object IDs, with a generic action description in place of the comment text.

For the course environment, use synthetic accounts and delete their data after assessment. Describe public visibility before a reader posts or shares data. Optional tracking or marketing would require a separate documented choice. This build has no marketing or analytics consent flow and collects operational request metrics without exposing user IDs, search queries, or review text as metric labels.

Before admitting real users, document the operator and contact, purpose and retention schedule, the applicable legal basis, access/export and deletion procedures, and how deletion applies to backups and references across services. Admin account deletion currently removes the Keycloak account. Removing a Keycloak account leaves related app content in MongoDB, so a complete erasure request requires an operator process across all five databases.

## Ethical analysis

Public reviews and follows can expose reading interests and social relationships. Use clear visibility controls, avoid building demographic profiles, and provide a straightforward path to report harassment or doxxing. Reader recommendations use explicit genre ratings and avoid sensitive traits. A small starter catalog can underrepresent less common genres and perspectives. The ranking reasons help readers understand why an item appears. Course evaluation can use synthetic activity to avoid involving real readers and should include examples from a variety of genres.
