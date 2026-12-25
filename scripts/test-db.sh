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

# A project of this run's own, so neither the dev stack, the e2e stack nor
# another worktree's run can be the one taken down below. See
# docs/worktrees.md.
export COMPOSE_PROJECT_NAME="bigshop-test-db-$$"
. scripts/lib/test-tidb.sh
trap tidb_stop EXIT

if command -v go >/dev/null 2>&1; then
  # While the database starts, because neither needs the other. A test that does
  # not compile is reported by the real run below.
  (cd api && go test -tags dbtest -run '^$' "$@" >/dev/null 2>&1) &
  compiling=$!
fi
tidb_start

# Without a package, `go test` means the one in the current directory, which
# has no tests, and passes.
case " $*" in
  *" ./"* | *" recipes"*) ;;
  *) set -- ./... "$@" ;;
esac

if command -v go >/dev/null 2>&1; then
  wait "$compiling" || true
  (cd api && TEST_DB_ADDR="127.0.0.1:$TIDB_PORT" go test -tags dbtest "$@")
else
  tidb_compose run --rm --no-deps -T -e TEST_DB_ADDR=tidb:4000 api go test -tags dbtest "$@"
fi
