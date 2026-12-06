# API contracts

All public application routes are under `/api`. JSON request bodies on the APIs use `Content-Type: application/json`. Authentication uses a Keycloak token in `Authorization: Bearer <token>`. An invalid or absent token on a protected operation yields 401. Role or identity failures yield 403. Validation yields 400. Missing or inaccessible resources yield 404.

## OpenAPI

| Service | Swagger | OpenAPI JSON |
| --- | --- | --- |
| Reviews | `/api/docs/reviews` | `/api/docs/reviews-json` |
| Users | `/api/docs/users` | `/api/docs/users-json` |
| Social | `/api/docs/social` | `/api/docs/social-json` |
| Notifications | `/api/docs/notifications` | `/api/docs/notifications-json` |
| Booklists | `/api/docs/booklists` | `/api/docs/booklists-json` |

Every API has `GET /api/health` on its own port and a service-specific health alias at `/api/<service>/health`. Prometheus metrics use the internal `GET /metrics`.

## Main operations

| Service | Method and path (under /api) | Access and response |
| --- | --- | --- |
| Reviews | `GET /feed?limit=30&cursor=<nextCursor>` | Signed-in reader. Returns `feed`, `lastRefreshed`, and `nextCursor` when more results exist. Limit is 1–100. |
| Reviews | `GET /shelf`, `GET /recommendations`, `GET /reviews` | Signed-in reader. Returns a shelf, recommendations, or review records. |
| Reviews | `GET /books/{book}` | Public. Returns the book's reviews and comment threads. URL-encode the title. |
| Reviews | `POST /reviews`, `POST /books/{book}/reviews` | Signed-in reader. Takes book title, rating in the range 1–5, review text, genre, optional status and cover URL. The account comes from the token. Returns the created review with 201. |
| Reviews | `POST /reviews/{reviewId}/comments`, `POST /comments/{commentId}/replies` | Signed-in reader. Message text is required. Replies also require the review ID. Accepts the comment with 201 or returns 404 for a missing parent. |
| Reviews | `POST /imports` | Signed-in reader. Takes a query and optional source. Returns 202 after the broker accepts it or 503 if unavailable. |
| Users | `POST /signup` | Public. Takes username, email, first name, last name, and password. Returns 201, 409 when the username or email is taken, 502 if Keycloak is unavailable. Keycloak error details stay in server logs. |
| Users | `POST /login` | Development/testing only: returns 404 unless `ENABLE_PASSWORD_LOGIN=true` (and the client allows Direct Access Grants). Takes username and password; returns a token response or 401. The browser uses OIDC with PKCE. |
| Users | `GET /profile/{username}`, `POST /profile/image`, `GET /users?search=<text>` | Signed-in reader. Email is only present in the caller's own profile. The image write takes `imageUrl`. |
| Users | `POST /admin/users/{username}/enabled`, `DELETE /admin/users/{username}` | Admin realm role. Status write takes boolean `enabled`. Deletion affects the identity record. |
| Social | `GET /friends`, `POST /friends`, `GET /friends/{friendId}/booklists` | Signed-in reader. Add a follow using `friendId`; following someone again is a no-op that returns the existing follow. Booklist lookup returns public lists or 503 if Booklists is unavailable. |
| Notifications | `GET /notifications`, `POST /notifications/{notificationId}/read` | Signed-in recipient. Returns up to 50 entries. Another reader's notification returns 404 on a mark-read request. |
| Booklists | `GET /booklists?search=<text>`, `GET /booklists/{ownerId}`, `GET /booklists/{listId}/items` | Public content can be viewed anonymously. Signed-in owners can read private lists and items. Unlisted items can be viewed with their list ID. |
| Booklists | `POST /booklists`, `POST /booklists/{listId}/items`, `DELETE /booklists/{listId}` | Signed-in owner. Create with `name`, optional `description`, `visibility`, `coverUrl`. Add an item using `bookId`, optional `notes` and `position`. |

Internal routes (`GET /internal/followers/{username}` on Social, `GET /internal/booklists/public/{ownerId}` on Booklists, `POST /internal/notifications` on Notifications) require `Authorization: Bearer <INTERNAL_API_KEY>` and return 403 otherwise. The Booklists lookup returns only public lists. None of these internal routes are exposed by the application ingress or frontend gateway.

## RabbitMQ

The durable topic exchange is `socialbook.events`. Producers validate [JSON schema contracts](../apps/backend/schemas/events) before publishing. The consumer checks the notification event payload and message ID before acknowledging.

| Routing key | Producer | Consumer and result |
| --- | --- | --- |
| `review.commented` | Reviews outbox relay | Notifications creates a generic notification for the review author or parent comment author. Stable message ID is the comment ID. |
| `booklist.updated` | Booklists | Notifications creates a follower notification for a public list update. |
| `review.created` | Reviews | Available for subscribers. The feed reads from MongoDB. |
| `import.requested` | Reviews | Durable import request queue. Processing catalog imports requires a worker. |

The notification queue is `socialbook.notification-delivery`. Malformed events, and events whose processing fails twice, are routed to `socialbook.notification-dead-letter`.
