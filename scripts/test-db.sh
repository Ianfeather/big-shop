#!/usr/bin/env bash
# Runs the Go tests with the database-backed ones included: starts a TiDB
# at production's version, holding the schema migrations/ builds, runs
# `go test -tags dbtest` against it, and removes it again.
#
#   scripts/test-db.sh                                        everything
#   scripts/test-db.sh ./internal/pkg/service -run TestCopy   any `go test` arguments
#   scripts/test-db.sh -race                                  everything, with a flag
#
# Needs Docker. Uses the host's Go if there is one and the api container's if
# not, like scripts/build-local.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then scripts/start-cloud-docker.sh; fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running, and these tests need it for TiDB." >&2
  exit 1
fi

# A project of this run's own, so neither the dev stack, the e2e stack nor
# another worktree's run can be the one taken down below. See "Multiple
# worktrees" in CLAUDE.md.
export COMPOSE_PROJECT_NAME="bigshop-test-db-$$"
compose() { docker compose -f docker-compose.yml -f docker/test-db.compose.yml "$@"; }

cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "Starting TiDB and replaying the migrations..."
if ! output="$(compose up -d tidb 2>&1 && compose run --rm -T tidb-setup 2>&1)"; then
  echo "The test database could not be built. The end of the output:" >&2
  tail -n 40 <<<"$output" >&2
  exit 1
fi

# Without a package, `go test` means the one in the current directory, which
# has no tests, and passes.
case " $*" in
  *" ./"* | *" recipes"*) ;;
  *) set -- ./... "$@" ;;
esac

if command -v go >/dev/null 2>&1; then
  addr="$(compose port tidb 4000)"
  (cd api && TEST_DB_ADDR="127.0.0.1:${addr##*:}" go test -tags dbtest "$@")
else
  compose run --rm --no-deps -T -e TEST_DB_ADDR=tidb:4000 api go test -tags dbtest "$@"
fi
