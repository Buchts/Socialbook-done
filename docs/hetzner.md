# Hetzner deployment evidence

The rebuilt application went live on 5 December 2026 on the Hetzner k3s cluster. Argo CD reported the root application and all eight child releases Synced and Healthy at revision `9c9e0f1dc162d543f500ca37ed6b04a9e0457f22`. [Live SocialBook](https://socialbook.204-168-223-99.nip.io)

## Separate microservice containers

Each service runs in its own Kubernetes Deployment and Pod. Each backend image selects the service's entry point at build time. The frontend is a sixth separate workload. The image ID column records the prefix of the running image ID returned by Kubernetes.

| Service | Deployment and container | Tagged image | Running image ID |
| --- | --- | --- | --- |
| Reviews | `socialbook-reviews` | `socialbook-hetzner-reviews:6ae8c4f751ea` | `e5c0dc7ef61c` |
| Users | `socialbook-users` | `socialbook-hetzner-users:6ae8c4f751ea` | `f542a6dd3243` |
| Social | `socialbook-social` | `socialbook-hetzner-social:6ae8c4f751ea` | `84b06df92ea4` |
| Notifications | `socialbook-notifications` | `socialbook-hetzner-notifications:6ae8c4f751ea` | `2d69eddf329d` |
| Booklists | `socialbook-booklists` | `socialbook-hetzner-booklists:6ae8c4f751ea` | `13b0e5325510` |
| Frontend | `socialbook-frontend` | `socialbook-hetzner-frontend:6ae8c4f751ea` | `d064a50b9fe7` |

## Verified on Hetzner

- The isolated staging namespace completed frontend, signup, sign-in, review creation, reader-specific shelf and comment notification checks. A comment accepted while staging RabbitMQ was stopped produced one notification after the broker restarted.
- The production application uses the existing Keycloak realm and public client. The five live API health routes returned success over HTTPS. All five OpenAPI JSON documents loaded. An unauthenticated feed request returned 401.
- The new persistent database contains the restored 60 reviews, one profile, two lists and two list items. The five old database archives were validated before the restore.
- Prometheus reported all five production API targets up. Grafana's health endpoint returned database status `ok`.
- cert-manager reported the SocialBook certificate Ready with expiry on 4 March 2027. Public requests passed standard certificate verification.

## GitOps on this node

The node follows GitHub `main`: **what is on `main` is what runs on the server.**

1. A push to `main` runs CI (tests, coverage gate, Helm lint, Compose smoke test).
2. On success, `docker-publish.yml` pushes `alazar111/socialbook-<service>:<commit SHA>` to Docker Hub and commits the new tags into `deploy/backend/values/*.yaml` and `deploy/frontend/values.yaml`.
3. Argo CD on the node (root app [`socialbook-hetzner`](../deploy/argocd/hetzner/root-app.yaml), children in [`apps.yaml`](../deploy/argocd/hetzner/apps.yaml)) polls `main` and rolls out the changed Deployments. The rolling update keeps the old pod serving until the new one passes its readiness probe.

The only node-specific setting is the Keycloak realm `Userenter` (see [Keycloak](keycloak.md#environments)). Secrets and database backups stay on the node, outside Git. The `keycloak`, `socialbook-grafana` and `socialbook-prometheus` applications also track `main` directly. The earlier in-cluster Git endpoint (`deploy/argocd/hetzner/git-source`) is no longer used.

Course sign-off still needs instructor approval, a GitHub Actions run for the rebuilt revision, and verification of encrypted internal traffic. Public HTTPS is active. The internal mTLS Helm profile has been rendered and needs validation in a mesh-enabled environment.
