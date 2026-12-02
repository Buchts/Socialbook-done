#!/usr/bin/env bash
set -euo pipefail
umask 077
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT=socialbook-dev.service
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/socialbook"
LOGS="$STATE/logs"

if [[ ${1:-} == --run ]]; then
    mkdir -p "$LOGS"
    chmod 700 "$LOGS"
    cd "$ROOT/apps/backend"
    npm run build
    npm run dev:build > "$LOGS/compiler.log" 2>&1 &
    for entry in reviews:5000 users:5001 social:5002 booklists:5003 notifications:5004; do
        service=${entry%:*}
        port=${entry#*:}
        env -u RABBITMQ_URL -u KEYCLOAK_URL \
            PORT="$port" BIND_HOST=127.0.0.1 \
            MONGODB_URI="mongodb://127.0.0.1:27017/$service" MONGODB_DB="$service" \
            node --watch --env-file=.env "dist/apps/$service/main.js" \
            > "$LOGS/$service.log" 2>&1 &
    done
    cd "$ROOT/apps/frontend"
    npm run dev -- --host 127.0.0.1 --port 5173 --strictPort > "$LOGS/frontend.log" 2>&1 &
    # If a long-running process exits, fail the unit; systemd cleans up its cgroup.
    wait -n || true
    echo 'A development process exited. Check the service journal and logs.' >&2
    exit 1
fi

for cmd in systemctl systemd-run docker node npm ss curl; do
    command -v "$cmd" >/dev/null || { echo "Missing command: $cmd" >&2; exit 1; }
done
systemctl --user show-environment >/dev/null || { echo 'User systemd unavailable.' >&2; exit 1; }
if systemctl --user is-active --quiet "$UNIT"; then
    echo 'Socialbook development service is already running.'
    exec "$ROOT/scripts/dev-status.sh"
fi
for file in apps/backend/.env apps/frontend/.env.local; do
    [[ -f "$ROOT/$file" ]] || { echo "Missing $file" >&2; exit 1; }
done
for dir in apps/backend apps/frontend; do
    [[ -d "$ROOT/$dir/node_modules" ]] || { echo "Run npm ci in $dir first." >&2; exit 1; }
done
# Never start over existing manual processes or other applications on these ports.
for port in 5000 5001 5002 5003 5004 5173; do
    if [[ -n $(ss -H -ltn "sport = :$port") ]]; then
        echo "Port $port is already occupied. Stop the existing process first." >&2
        exit 1
    fi
done
# Check the backend's local auth and broker destinations without displaying secrets.
(
    cd "$ROOT/apps/backend"
    env -u KEYCLOAK_URL -u RABBITMQ_URL node --env-file=.env <<'JS'
for (const [key, protocol, port] of [['KEYCLOAK_URL', 'http:', '8081'], ['RABBITMQ_URL', 'amqp:', '5672']]) {
  const u = new URL(process.env[key]);
  if (u.protocol !== protocol || !['localhost', '127.0.0.1'].includes(u.hostname) || u.port !== port) {
    throw new Error(`${key} must point to local development infrastructure`);
  }
}
JS
)
mkdir -p "$LOGS"
chmod 700 "$LOGS"
docker start socialbook-mongo socialbook-keycloak socialbook-rabbitmq
ready=0
for ((i=0;i<60;i++)); do
    if docker exec socialbook-mongo mongosh --quiet --eval 'quit(db.adminCommand({ping:1}).ok === 1 ? 0 : 1)' >/dev/null 2>&1 &&
       curl -fsS --max-time 2 http://localhost:8081/realms/Userenter/.well-known/openid-configuration >/dev/null &&
       docker exec socialbook-rabbitmq rabbitmq-diagnostics -q check_running >/dev/null 2>&1; then
        ready=1; break
    fi
    sleep 2
done
[[ $ready == 1 ]] || { echo 'Local infrastructure did not become ready.' >&2; exit 1; }
systemd-run --user --unit="$UNIT" --collect --property=Type=exec \
    --property=KillMode=control-group --property=TimeoutStopSec=15s \
    --setenv="PATH=$PATH" --setenv="XDG_STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}" \
    --working-directory="$ROOT" "$ROOT/scripts/dev-start.sh" --run
for ((i=0;i<60;i++)); do
    if ! systemctl --user is-active --quiet "$UNIT"; then
        echo 'Development service exited. See journalctl --user -u socialbook-dev.service -n 40.' >&2
        exit 1
    fi
    if "$ROOT/scripts/dev-status.sh" >/dev/null 2>&1; then
        echo 'Socialbook is ready: http://localhost:5173'
        exec "$ROOT/scripts/dev-status.sh"
    fi
    sleep 2
done
echo 'Startup verification timed out. Check dev-status.sh and logs.' >&2
exit 1
