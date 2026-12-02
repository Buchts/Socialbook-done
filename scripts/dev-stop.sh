#!/usr/bin/env bash
set -euo pipefail
if systemctl --user is-active --quiet socialbook-dev.service; then
    systemctl --user stop socialbook-dev.service
else
    echo 'Managed development service is not running.'
fi
# Retain infrastructure and data unless explicitly asked to stop it.
case ${1:-} in
    '') echo 'Application stopped; Docker infrastructure left running.' ;;
    --infra) docker stop socialbook-rabbitmq socialbook-keycloak socialbook-mongo ;;
    *) echo 'Usage: dev-stop.sh [--infra]' >&2; exit 2 ;;
esac
