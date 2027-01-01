#!/bin/sh
set -eu

export GARAGE_WEBUI__DATABASE_URL='postgres://garage_webui:local-database-password@localhost:5432/garage_webui?sslmode=disable'
export GARAGE_WEBUI__GARAGE_URL='http://localhost:3903'
export GARAGE_WEBUI__SESSION_SECRET='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
export GARAGE_WEBUI__PUBLIC_URL='http://localhost:8080'
export GARAGE_WEBUI__S3_PUBLIC_URL='http://localhost:3900'
export GARAGE_WEBUI__ROUTE_PREFIX="${ROUTE_PREFIX:-}"

if [ "$1" = run ]; then
  exec go run ./cmd/garage-webui --debug --access-log
fi

export SEED_MODE="$1"
export SEED_WEBUI_PORT=8080
session="${GARAGE_WEBUI__PUBLIC_URL}${GARAGE_WEBUI__ROUTE_PREFIX%/}/api/session"

ready() {
  curl --silent --fail --max-time 2 "$session" >/dev/null
}

if ready; then
  exec node dev/seed/seed.mjs
fi

# Recheck after building in case a concurrent make run has finished starting.
make dev-up build
if ready; then
  exec node dev/seed/seed.mjs
fi

bin/garage-webui --listen-address 127.0.0.1:8080 --management-listen-address 127.0.0.1:0 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

attempt=0
until ready; do
  if ! kill -0 "$pid" 2>/dev/null || [ "$attempt" -ge 60 ]; then
    echo "Development Web UI failed to start at $session" >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep 1
done

node dev/seed/seed.mjs
