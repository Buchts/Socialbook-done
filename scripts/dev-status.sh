#!/usr/bin/env bash
set -u
failed=0
if systemctl --user is-active --quiet socialbook-dev.service; then
    echo 'Managed development service: active'
else
    echo 'Managed development service: inactive'
    failed=1
fi
for name in socialbook-mongo socialbook-keycloak socialbook-rabbitmq; do
    if [[ $(docker inspect --format '{{.State.Running}}' "$name" 2>/dev/null) == true ]]; then
        echo "$name: running"
    else
        echo "$name: not running"
        failed=1
    fi
done
for entry in reviews:5000 users:5001 social:5002 booklists:5003 notifications:5004; do
    service=${entry%:*}; port=${entry#*:}
    if body=$(curl -fsS --max-time 2 "http://127.0.0.1:$port/api/health" 2>/dev/null) &&
       printf '%s' "$body" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{let x=JSON.parse(s);process.exit(x.status==="ok"&&x.service===process.argv[1]?0:1)}catch{process.exit(1)}})' "$service"; then
        echo "$service ($port): OK"
    else
        echo "$service ($port): unavailable or unexpected health response"
        failed=1
    fi
done
if curl -fsS --max-time 2 http://127.0.0.1:5173/ >/dev/null 2>&1 &&
   curl -fsS --max-time 2 http://127.0.0.1:5173/api/health >/dev/null 2>&1; then
    echo 'frontend (5173): OK; API proxy responding'
else
    echo 'frontend (5173): unavailable or proxy failed'
    failed=1
fi
exit "$failed"
