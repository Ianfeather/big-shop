# Sourced by scripts/test-db.sh and scripts/e2e.sh, from the repo root: a
# throwaway TiDB at production's version, holding the schema migrations/ builds
# and the dev seed.
#
# The caller exports COMPOSE_PROJECT_NAME first, and calls tidb_stop when done.

tidb_compose() {
  docker compose -f docker-compose.yml -f docker/test-db.compose.yml "$@"
}

# Whatever it printed.
tidb_logs() {
  if [ -n "${tidb_dir:-}" ]; then cat "$tidb_dir/log"; else tidb_compose logs tidb; fi
}

tidb_stop() {
  if [ -n "${tidb_dir:-}" ]; then
    kill "$tidb_pid" 2>/dev/null || true
    wait "$tidb_pid" 2>/dev/null || true
    rm -rf "$tidb_dir"
  else
    tidb_compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  fi
}

# Starts it, and sets TIDB_PORT to where it is on 127.0.0.1.
tidb_start() {
  echo "Starting TiDB and replaying the migrations..."
  if [ -n "${TIDB_SERVER:-}" ]; then tidb_run_server; else tidb_run_container || return 1; fi
  local output
  if ! output="$(tidb_setup 2>&1)"; then
    echo "The test database could not be built. The end of the output:" >&2
    tail -n 40 <<<"$output" >&2
    return 1
  fi
  echo "The database is ready, ${SECONDS}s in."
}

tidb_run_container() {
  if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then scripts/start-cloud-docker.sh; fi
  if ! docker info >/dev/null 2>&1; then
    echo "Docker is not running, and these tests need it for TiDB." >&2
    return 1
  fi
  local output
  if ! output="$(tidb_compose up -d tidb 2>&1)"; then
    echo "TiDB did not start. The end of the output:" >&2
    tail -n 40 <<<"$output" >&2
    return 1
  fi
  TIDB_PORT="$(tidb_compose port tidb 4000)"
  TIDB_PORT="${TIDB_PORT##*:}"
}

# TIDB_SERVER names the server's own binary, as .github/actions/tidb sets it. The
# same version as the container and the same flags, without an image to download.
# tidb_setup is what waits for it to answer.
tidb_run_server() {
  TIDB_PORT=4000
  tidb_dir="$(mktemp -d)"
  "$TIDB_SERVER" --store=unistore --path= --host 127.0.0.1 -P "$TIDB_PORT" \
    --report-status=false --socket= --temp-dir "$tidb_dir/tmp" >"$tidb_dir/log" 2>&1 &
  tidb_pid=$!
}

# With the host's MySQL client if there is one, as on a CI runner, because the
# container's costs a 250 MB download.
tidb_setup() {
  if command -v mysql >/dev/null 2>&1; then
    MYSQL_HOST=127.0.0.1 MYSQL_TCP_PORT="$TIDB_PORT" MYSQL_ROOT_PASSWORD=root \
      INIT="$PWD/docker/mysql-init" MIGRATIONS="$PWD/migrations" SEED="$PWD/docker/mysql-seed" \
      bash docker/test-db-setup.sh
  else
    tidb_compose run --rm -T tidb-setup
  fi
}
