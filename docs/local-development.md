# Socialbook — Local Development Environment

## 1. Prerequisites

- Linux Mint with systemd user services
- Node.js v20.20.2
- npm 10.8.2
- Docker and Docker Compose
- Installed frontend and backend npm dependencies
- Configured local MongoDB, Keycloak and RabbitMQ containers

## 2. Daily development commands

Run from the repository root:

```bash
./scripts/dev-start.sh
```

Open http://localhost:5173.

Check application status:

```bash
./scripts/dev-status.sh
```

Stop application processes:

```bash
./scripts/dev-stop.sh
```

Stop application processes and infrastructure:

```bash
./scripts/dev-stop.sh --infra
```

The application is managed through the systemd user service socialbook-dev.service. Terminals can be closed while the application is running.

## 3. Local services

| Component | Port |
|---|---:|
| Frontend | 5173 |
| Reviews | 5000 |
| Users | 5001 |
| Social | 5002 |
| Booklists | 5003 |
| Notifications | 5004 |
| MongoDB | 27017 |
| Keycloak | 8081 |
| RabbitMQ | 5672 |
| RabbitMQ management | 15672 |

All published local application ports are restricted to loopback addresses.

## 4. Development behavior

- Vite provides frontend hot module replacement.
- TypeScript watch mode compiles backend changes.
- Node.js watch mode automatically restarts backend processes.
- Each backend service uses its designated logical MongoDB database.
- Application processes can be stopped without removing infrastructure containers or persistent data.

## 5. Configuration and security

Local configuration files:

- apps/backend/.env
- apps/frontend/.env.local

Both files are excluded from Git.

Never commit credentials or tokens.

BIND_HOST allows backend services to listen on localhost during development while retaining compatibility with Kubernetes deployments.

Local plaintext communication is restricted to development with synthetic data. Deployed communication must satisfy the strict TLS architecture.

Logical database separation is implemented locally. Credential-based database isolation remains planned.

## 6. Verified functionality

Verified on 2026-12-02:

- All five backend health endpoints.
- Frontend and API proxy.
- Account registration.
- Login and logout.
- User profile.
- Booklist creation.
- Automatic backend recompilation and restarting.
- RabbitMQ authentication and consumer registration.
- Managed application startup, shutdown and restart.

## 7. Known limitations

- General book catalog endpoint is not yet implemented.
- Review creation, reading shelves and activity feed remain functionally unverified.
- RabbitMQ event delivery and recovery require further testing.
- Current feed and shelf endpoints remain in Reviews until their planned ownership changes.
- University cluster access and strict TLS feasibility remain unverified.
- Setup currently depends on preconfigured local infrastructure containers and environment files.

## 8. Next phase

Proceed to Phase 1 — Tests and CI.

Maintain local development configuration separately from the university deployment configuration.
