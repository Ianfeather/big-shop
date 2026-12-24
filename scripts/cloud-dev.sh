#!/usr/bin/env bash
# Runs the whole app in a Claude Code cloud VM: MySQL in Docker, the Go API and
# Next.js on the host, and a stand-in for the Netlify proxy between them.
#
#   npm run dev:cloud            start (or restart, picking up Go changes)
#   npm run dev:cloud -- stop    stop everything; the database volume is kept
#
# It returns once everything answers, leaving the processes in the background,
# because an agent cannot hold a foreground server open and carry on working.
#
# Two differences from scripts/dev-full.sh, which is the one to use on a laptop:
#
#   - The API is built with the host's Go. Its dev image needs `go mod download`
#     inside a container, and containers cannot reach the VM's outbound proxy.
#     There is no hot reload, so re-run this after editing Go.
#   - The browser reaches the API at /api/bigshop on the web origin, as it does
#     in production, instead of cross-origin on the API's own port. Next.js does
#     the forwarding (API_PROXY_TARGET in next.config.js); in production it is
#     the rewrite in netlify.toml.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  echo "Not a cloud session - use 'npm run dev:full' instead." >&2
  exit 1
fi

export DB_PORT="${DB_PORT:-3308}"
API_PORT=8080 # fixed in api/main.go
WEB_PORT="${WEB_PORT:-3000}"
RUN_DIR=/tmp/bigshop-dev
mkdir -p "$RUN_DIR"

# Each server is started with setsid, so its pid is also its process group and
# this takes `next dev`'s children with it.
stop_server() {
  local pidfile="$RUN_DIR/$1.pid" pid
  [ -f "$pidfile" ] || return 0
  pid="$(cat "$pidfile")"
  rm -f "$pidfile"
  kill -- "-$pid" 2>/dev/null || return 0
  for _ in $(seq 1 50); do
    kill -0 -- "-$pid" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -9 -- "-$pid" 2>/dev/null || true
}

# start_server <name> <command...>
start_server() {
  local name="$1"
  shift
  setsid "$@" >"$RUN_DIR/$name.log" 2>&1 </dev/null &
  echo $! >"$RUN_DIR/$name.pid"
}

# wait_for <name> <url>: fails as soon as the server exits, or after 60 seconds.
wait_for() {
  local pid
  pid="$(cat "$RUN_DIR/$1.pid")"
  for _ in $(seq 1 120); do
    kill -0 "$pid" 2>/dev/null || return 1
    curl -sf --max-time 30 -o /dev/null "$2" && return 0
    sleep 0.5
  done
  return 1
}

fail() {
  echo "$1 did not start. The end of $RUN_DIR/$1.log:" >&2
  tail -n 30 "$RUN_DIR/$1.log" >&2
  stop_server web
  stop_server api
  exit 1
}

require_free_port() {
  if lsof -i ":$1" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "Port $1 is in use by something this script did not start." >&2
    exit 1
  fi
}

case "${1:-start}" in
  start) ;;
  stop)
    stop_server web
    stop_server api
    if docker info >/dev/null 2>&1; then docker compose stop db; fi
    exit 0
    ;;
  *)
    echo "usage: $0 [start|stop]" >&2
    exit 2
    ;;
esac

stop_server web
stop_server api
require_free_port "$API_PORT"
require_free_port "$WEB_PORT"

if ! docker info >/dev/null 2>&1; then
  echo "Starting Docker..."
  setsid dockerd >"$RUN_DIR/dockerd.log" 2>&1 </dev/null &
  for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
  docker info >/dev/null 2>&1 || {
    echo "Docker did not start - see $RUN_DIR/dockerd.log" >&2
    exit 1
  }
fi

echo "Starting MySQL..."
scripts/ensure-db-current.sh
docker compose up -d --wait db >/dev/null 2>&1 || {
  echo "MySQL is not healthy - see 'docker compose logs db'." >&2
  exit 1
}

echo "Building and starting the Go API..."
(cd api && go build -o "$RUN_DIR/api" .)
# The same account and settings as the `api` service in docker-compose.yml.
start_server api env \
  DISABLE_AUTH=true DEV_USER_ID=local-dev-user \
  TIDB_HOST=127.0.0.1 TIDB_PORT="$DB_PORT" TIDB_DB=bigshop \
  TIDB_USER=bigshop_api TIDB_PASSWORD=bigshop_api \
  "$RUN_DIR/api" serve
wait_for api "http://localhost:$API_PORT/api/bigshop/health" || fail api

echo "Starting Next.js..."
start_server web env \
  API_PROXY_TARGET="http://localhost:$API_PORT" \
  NEXT_PUBLIC_API_HOST=/api/bigshop \
  API_HOST_INTERNAL="http://localhost:$API_PORT/api/bigshop" \
  NEXT_PUBLIC_HOST="http://localhost:$WEB_PORT" \
  node_modules/.bin/next dev -p "$WEB_PORT"
# Through the proxy, so this covers Next.js and the forwarding together.
wait_for web "http://localhost:$WEB_PORT/api/bigshop/health" || fail web

cat <<MSG

Up:
  app             http://localhost:$WEB_PORT
  API, proxied    http://localhost:$WEB_PORT/api/bigshop
  API, direct     http://localhost:$API_PORT/api/bigshop
  logs            $RUN_DIR/api.log, $RUN_DIR/web.log
MSG
