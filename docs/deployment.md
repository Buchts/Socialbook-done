# Deployment and operations

## Local Docker demonstration

Run from the repository root with Docker Desktop or Docker Engine.

```bash
docker compose up --build --wait --wait-timeout 240
node scripts/smoke-compose.mjs
```

Open [the local frontend](http://localhost:5173). Create an account and use **Sign in with Keycloak**. Compose starts all five APIs, MongoDB, RabbitMQ, and a disposable Keycloak realm. The browser uses its local Keycloak address. The API retrieves identity keys over the Compose network. Local credentials and HTTP are for the isolated demo.

For the reliability demo, create a review as one account, stop the local broker with `docker compose stop rabbitmq`, and comment as a different account. Start the broker with `docker compose start rabbitmq`. Verify one notification appears for the review author, and repeat after restarting the Notifications API.

## Kubernetes and Argo CD

The [Argo CD root app](../deploy/argocd/bootstrap-app.yaml) tracks the [application definitions](../deploy/argocd). They deploy the five APIs, MongoDB and RabbitMQ, React and Nginx, Keycloak and PostgreSQL, ingress, Prometheus, and Grafana. The repository currently targets the existing SocialBook IP-derived hosts. Update [the ingress values](../deploy/ingress/values.yaml), [Keycloak values](../deploy/keycloak/values.yaml), [frontend values](../deploy/frontend/values.yaml), and the [per-service API values](../deploy/backend/values) together when changing domains.

### Provision the environment

1. Confirm the Kubernetes context and cluster permission. The default destination namespaces are `socialbook`, `keycloak`, `monitoring`, and `argocd`. Install or request access to Argo CD, Traefik, cert-manager, and persistent storage.
2. Point both hostnames at the ingress address. The Keycloak PostgreSQL release expects the `local-path` storage class. Override it for clusters that use a different class. The MongoDB and RabbitMQ chart uses the cluster default unless its storage class is configured.
3. Before syncing, create these secrets from your operator secret store. Different namespaces can use identical key names in distinct Secrets.

| Namespace | Secret | Keys |
| --- | --- | --- |
| socialbook | socialbook-data | `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`, `MONGODB_URI`, `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS`, `RABBITMQ_URL`, `INTERNAL_API_KEY` |
| socialbook | socialbook-users | `KEYCLOAK_ADMIN_CLIENT_SECRET` |
| keycloak | postgres-secret | `POSTGRES_USER`, `POSTGRES_PASSWORD` |
| keycloak | keycloak-db-secret | `username`, `password` matching the PostgreSQL account |
| keycloak | keycloak-admin-secret | `username`, `password` (initial master-realm admin) |
| keycloak | socialbook-admin-client | `secret`: the same value as `KEYCLOAK_ADMIN_CLIENT_SECRET` in socialbook-users; imported as the `socialbook-admin` client secret |
| monitoring | socialbook-grafana-admin | `password` |

For the default chart, MongoDB uses host `socialbook-mongo:27017` with `authSource=admin`. RabbitMQ uses host `socialbook-rabbitmq:5672` and a heartbeat. Use URI-encoded credentials. Existing database volumes retain the credentials from initialization. Changing a Secret does not change credentials already stored in the database.

4. Set `realmImport.appOrigin` in [Keycloak values](../deploy/keycloak/values.yaml) to the app URL. On first start Keycloak imports the `socialbook` realm: the public `socialbook` client (Standard Flow, S256 PKCE, Direct Access Grants off, audience mapper), the `socialbook-admin` service account and the `admin` role. An existing realm is left untouched. Afterwards, assign the `admin` realm role to moderators in the admin console. If you are upgrading an existing Keycloak 23 install, back up PostgreSQL first: see [Keycloak and authentication](keycloak.md#upgrading-keycloak).
5. Configure the repository's Docker Hub workflow credentials and enable Actions. After the changes and image tags reach the tracked branch, apply the root application using the confirmed context.

```bash
kubectl apply -f deploy/argocd/bootstrap-app.yaml
kubectl get applications -n argocd
kubectl get pods,svc,ingress,pvc -n socialbook
kubectl get pods,ingress,certificate -n keycloak
kubectl get pods,svc -n monitoring
```

The Docker workflow publishes immutable commit tags and updates Helm values. Argo CD reconciles those values. To roll back, revert the affected image values in Git and verify the Argo sync and service health. Keep database schema compatibility in mind before reverting an image.

### Certificates and renewal

Use an existing `letsencrypt-prod` ClusterIssuer or provision one from [the transport-security chart](../deploy/transport-security) with `acme.enabled=true` and your `acme.email`. Use Let's Encrypt staging when rehearsing setup. DNS and public port 80 must allow the challenge to complete. Both app and identity ingresses declare the issuer and their own certificate Secrets. cert-manager's ingress shim creates and renews the certificates and stores the private keys in the corresponding Secrets. Review Certificate conditions, the expiry and the renewal time from `kubectl describe certificate`. Use `cmctl renew` for a controlled renewal rehearsal and verify the served certificate with an HTTPS request. [cert-manager ingress setup](https://cert-manager.io/docs/usage/ingress/)

The default ingress configuration terminates TLS at the edge. For encryption between workloads, enroll the ingress controller and the SocialBook, Keycloak and monitoring namespaces in the mesh, and roll out proxy injection. Confirm the application requests and Prometheus scrapes traverse the mesh, then enable `mesh.enabled=true` in the transport-security chart to install namespace-wide STRICT policies. Preserve the ACME options in the same Helm values if this release also owns the issuer. Verify broker, database, identity, scrape and browser traffic after enabling the policies. [Istio peer authentication](https://istio.io/latest/docs/reference/config/security/peer_authentication/)

### Observe and verify

- Open Prometheus locally with `kubectl -n monitoring port-forward svc/socialbook-prometheus 9090:9090`. In **Targets**, confirm all five API services are scraped and labelled appropriately.
- Open Grafana locally with `kubectl -n monitoring port-forward svc/socialbook-grafana 3000:3000`. Load the SocialBook dashboard, generate traffic, and inspect request rate, p95 and 5xx metrics.
- Exercise signup and PKCE login, a review and a comment, the user's shelf, and the recipient's notification page. Verify the app and Keycloak certificates from outside the cluster.
- Run the [load test](performance.md) and record results with the deployed resources and revision. Save the Actions run, Argo application health, and Grafana screenshots as course evidence.
