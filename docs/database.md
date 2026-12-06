# Database design

MongoDB fits the application's document reads and independent service schemas. Reviews and booklists return structured JSON directly, while indexes serve the known lookup patterns. Separately growing comments and list items use their own collections. Keycloak runs on PostgreSQL for identity and administrative data.

| Service | Collections and relationships | Important indexes |
| --- | --- | --- |
| Reviews | A review represents a reader's rating of a book. Comments reference a review ID and may reference a parent comment in the same review. | Default ObjectId for feed pages, compound book/time and reader/time indexes, comment review/time index, partial pending-notification index |
| Users | A profile image record references a Keycloak username. Passwords and account details belong to Keycloak. | Unique username |
| Social | Each follow links an owner username to a followed username. | Unique owner/friend pair, reverse follower index |
| Booklists | A list belongs to a username. List items reference the list ID and a book identifier. | Owner/update time, visibility/update time, list/position index |
| Notifications | Each notification belongs to a recipient. Review, comment and list references are optional. | Recipient/creation time, unique sparse source event ID |

Cross-service IDs are application references. Within Reviews, replies are checked against the parent review. Within Booklists, the API checks the list's visibility and the caller's ownership before serving private data or applying a write. The notification event ID is sparse so records from before the event migration are preserved. MongoDB builds indexes on service startup. Use separate database credentials and scheduled backups if deploying beyond the course environment.
