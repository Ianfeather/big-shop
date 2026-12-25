#!/usr/bin/env bash
# The Playwright suite against production's kind of stack: a production build of
# Next.js, the compiled Go API, and TiDB. For CI and cloud sessions, which have Go
# on the host. On a laptop, use `npm run test:e2e`.
#
#   scripts/e2e.sh                              everything
#   scripts/e2e.sh e2e/recipe.spec.ts --trace on   any `playwright test` arguments
#
# Nothing here is compiled on first visit, as it is under `next dev`, so the suite
# spends its time on the app. Every run starts from a new database.
#
# Leaves a build with sign-in turned off in .next/. Nothing deploys from there:
# Netlify makes its own.
set -euo pipefail
cd "$(dirname "$0")/.."

API_PORT=8080 # fixed in api/main.go
WEB_PORT="${WEB_PORT:-3000}"
WEB="http://localhost:$WEB_PORT"
LOGS="${E2E_LOGS:-/tmp/bigshop-e2e}"
mkdir -p "$LOGS"
rm -f "$LOGS"/*.log

for port in "$API_PORT" "$WEB_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is already in use. In a cloud session: npm run dev:cloud -- stop" >&2
    exit 1
  fi
done

export COMPOSE_PROJECT_NAME="bigshop-e2e-$$"
. scripts/lib/test-tidb.sh

servers=()
cleanup() {
  [ "${#servers[@]}" = 0 ] || kill "${servers[@]}" 2>/dev/null || true
  tidb_logs >"$LOGS/tidb.log" 2>&1 || true
  tidb_stop
}
trap cleanup EXIT

# The same variables cloud-dev.sh gives `next dev`: the browser reaches the API
# at /api/bigshop on the web origin, as it does in production. Next.js puts the
# NEXT_PUBLIC_ ones and the rewrite into the build, so the build needs them too.
export API_PROXY_TARGET="http://localhost:$API_PORT" \
  NEXT_PUBLIC_API_HOST=/api/bigshop \
  API_HOST_INTERNAL="http://localhost:$API_PORT/api/bigshop" \
  NEXT_PUBLIC_HOST="$WEB" \
  NEXT_PUBLIC_DISABLE_AUTH=true
# Similar Recipes off, and no telemetry: see playwright.config.ts.
export TYPESAFE_API_KEY= OTEL_EXPORTER_OTLP_ENDPOINT=

# None of these needs another. The database is the one that sets a variable, so
# it is the one in this shell.
echo "Building the site and the API..."
(cd api && go build -o "$LOGS/api" .) >"$LOGS/api-build.log" 2>&1 &
api_build=$!
node_modules/.bin/next build >"$LOGS/web-build.log" 2>&1 &
web_build=$!
# The headless build alone, and not --with-deps: a runner has the libraries, and
# installing the fonts it lacks took longer than the browser. E2E_CHROMIUM names
# one that is already here.
browser=
if [ -z "${E2E_CHROMIUM:-}" ]; then
  npx playwright install --only-shell chromium >"$LOGS/browser.log" 2>&1 &
  browser=$!
fi
tidb_start
[ -z "$browser" ] || wait "$browser" || { cat "$LOGS/browser.log" >&2; exit 1; }
wait "$api_build" || { cat "$LOGS/api-build.log" >&2; exit 1; }
wait "$web_build" || { cat "$LOGS/web-build.log" >&2; exit 1; }
echo "Site and API built, ${SECONDS}s in."

# The same account and settings as the `api` service in docker-compose.yml.
DISABLE_AUTH=true DEV_USER_ID=local-dev-user \
  TIDB_HOST=127.0.0.1 TIDB_PORT="$TIDB_PORT" TIDB_DB=bigshop \
  TIDB_USER=bigshop_api TIDB_PASSWORD=bigshop_api \
  "$LOGS/api" serve >"$LOGS/api.log" 2>&1 &
servers+=($!)
node_modules/.bin/next start -p "$WEB_PORT" >"$LOGS/web.log" 2>&1 &
servers+=($!)

# Through the proxy, so this covers both servers and the forwarding between them.
for attempt in $(seq 1 150); do
  curl -sf --max-time 5 -o /dev/null "$WEB/api/bigshop/health" && break
  if [ "$attempt" = 150 ] || ! kill -0 "${servers[@]}" 2>/dev/null; then
    echo "The app did not start:" >&2
    tail -n 30 "$LOGS/api.log" "$LOGS/web.log" >&2
    exit 1
  fi
  sleep 0.2
done

echo "The app is up, ${SECONDS}s in."

E2E_EXTERNAL_URL="$WEB" npx playwright test "$@"
