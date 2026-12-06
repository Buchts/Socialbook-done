# M7011E project proposal

SocialBook helps readers discover books, compare reviews, keep reading lists, and follow other readers. The React frontend talks to five NestJS APIs. Each API owns its application data. Keycloak handles sign-in and roles.

## Demonstration

1. Sign in as two readers. Their reading history and genre ratings produce different shelves and recommendations.
2. Post a comment as the second reader. The review owner sees a notification without a page reload.
3. Stop RabbitMQ during a comment write, restart it, and verify that the notification arrives once.
4. Compare feed latency, response size, and MongoDB documents examined with and without pagination.
5. Show Argo CD application health, Prometheus targets, Grafana request metrics, and the certificates used by the deployment.

The team will submit the proposal under the M7011E approval process. Add team names, submission date, and the instructor's approval reference when available.
