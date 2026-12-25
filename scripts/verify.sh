#!/usr/bin/env bash
# Every automated check a change has to pass before it is merged, in one
# command. The list, and what is left for a person to look at, is in
# .claude/skills/verify-big-shop/SKILL.md.
#
#   scripts/verify.sh [name]     everything, with the results saved to
#                                verifications/<name>/checks.md. The name says
#                                what the change is; it defaults to the branch.
#   scripts/verify.sh checks     everything that needs no running app
#   scripts/verify.sh web        the half of those that needs Node
#   scripts/verify.sh go         the half that needs Go
#   scripts/verify.sh e2e        only the Playwright suite
#
# All but the first save no results. `web` and `go` are what the two jobs in
# .github/workflows/ci.yml run, so a check added here is in CI too.
#
# Checks that do not affect each other run at the same time, and all of them run
# to the end, so one failure does not hide another. Each writes its output to
# its own file in $VERIFY_LOGS (/tmp/bigshop-verify).
set -uo pipefail
cd "$(dirname "$0")/.."

LOGS="${VERIFY_LOGS:-/tmp/bigshop-verify}"
mkdir -p "$LOGS"
rm -f "$LOGS"/*.log "$LOGS"/*.result

what=all
name=""
case "${1:-}" in
  checks | web | go | e2e) what="$1" ;;
  *) name="${1:-$(git branch --show-current | sed 's|.*/||')}" ;;
esac
if [ "$what" = all ] && ! [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "usage: $0 [name | checks | web | go | e2e]" >&2
  echo "A name may hold letters, digits, dots, dashes and underscores." >&2
  exit 2
fi

# What is being checked, noted before anything runs. Results from an earlier run
# are not part of the change.
commit="$(git rev-parse HEAD)"
uncommitted="$(git status --porcelain -- . ':(exclude)verifications')"

# check <name> <command...>: run it, keep its output, record how it went.
check() {
  local name="$1" start=$SECONDS outcome=pass
  shift
  "$@" >"$LOGS/$name.log" 2>&1 || outcome=FAIL
  echo "$outcome $((SECONDS - start))s" >"$LOGS/$name.result"
  printf '%-4s  %-16s %4ss\n' "$outcome" "$name" "$((SECONDS - start))"
}

# --- The checks that need Node. -----------------------------------------------

# A script that loses its executable bit is invisible in review, and the first
# symptom is a deploy dying on "Permission denied" (#164). `:(glob)` stops `*`
# matching across `/`: scripts/lib/ is sourced, so 0644 is right for it.
scripts_executable() {
  local bad
  bad="$(git ls-files -s ':(glob)scripts/*.sh' | awk '$1 != "100755" { print $4 }')"
  [ -z "$bad" ] || { echo "Not executable in git: $bad"; echo "Fix with: git update-index --chmod=+x <file>"; return 1; }
}

# The pinned openapi-typescript: another version's output would read as drift.
api_types_drift() {
  diff -u types/api.d.ts <(node_modules/.bin/openapi-typescript docs/openapi.yaml) ||
    { echo "Fix with: npm run generate:api-types"; return 1; }
}

web_checks() {
  # `next build` type-checks everything tsconfig.json includes, tests too, so
  # there is no separate `npm run typecheck`.
  check types-and-build npm run build &
  check lint npm run lint &
  check unit-tests npm run test &
  check scripts-mode scripts_executable &
  check api-types-drift api_types_drift &
  wait
}

# --- The checks that need Go. -------------------------------------------------

# `gofmt -l`, not `go fmt`, which rewrites the files and exits 0 regardless.
go_format() {
  local bad
  bad="$(cd api && gofmt -l .)" || return 1
  [ -z "$bad" ] || { echo "Not gofmt'd: $bad"; return 1; }
}

# With the tag, because the database-backed tests sit behind it. It only adds
# files, so one run with it covers what a run without it would. The same goes for
# the tests, which is why there is no plain `go test ./...` here.
go_vet() { (cd api && go vet -tags dbtest ./...); }

# -race because internal/pkg/purge is concurrent, and the way its ordering
# argument gets broken is a data race that a plain `go test` does not report.
go_test() { ./scripts/test-db.sh -race; }

openapi_drift() {
  diff -u docs/openapi.yaml <(cd api && go run . openapi) ||
    { echo "Fix with: cd api && go run . openapi > ../docs/openapi.yaml"; return 1; }
}

# An edited migration, or one numbered below an applied one, replays perfectly on
# every database built from empty. It fails only on production, after the merge.
#
# Compared with what master is now, not when this clone last fetched it. CI has
# just fetched, and says what to compare with.
migrations() {
  [ -n "${MIGRATIONS_BASE:-}" ] || git fetch --quiet origin master
  ./scripts/check-migrations-append-only.sh "${MIGRATIONS_BASE:-origin/master}"
}

go_checks() {
  if ! command -v go >/dev/null; then
    echo "Go is not installed here. Run ./scripts/build-local.sh for these" >&2
    echo "checks in a container, then '$0 e2e'." >&2
    exit 1
  fi
  check go-format go_format &
  check go-vet go_vet &
  check go-tests go_test &
  check openapi-drift openapi_drift &
  check migrations migrations &
  wait
}

# --- The Playwright suite, always against a new database. ---------------------

e2e() {
  if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
    npm run test:e2e -- --trace off
    return
  fi
  # It needs the ports of a running dev:cloud, whose database is separate and kept.
  ./scripts/cloud-dev.sh stop
  E2E_CHROMIUM=/opt/pw-browsers/chromium ./scripts/e2e.sh --trace off
}

# ------------------------------------------------------------------------------

case "$what" in
  web) web_checks ;;
  go) go_checks ;;
  all | checks)
    go_checks
    web_checks
    ;;
esac

# Alone, because its assertions have timeouts and the checks use every core.
case "$what" in all | e2e) check e2e e2e ;; esac

failed="$(grep -l FAIL "$LOGS"/*.result | xargs -rn1 basename -s .result)"
counts="$(grep -hE '^ +(Test Files|Tests) |^ +[0-9]+ (passed|failed|flaky|skipped)' \
  "$LOGS"/unit-tests.log "$LOGS"/e2e.log 2>/dev/null)"
echo
echo "$counts"

if [ "$what" = all ]; then
  report="verifications/$name/checks.md"
  mkdir -p "$(dirname "$report")"
  {
    echo "# Automated checks: $([ -z "$failed" ] && echo passed || echo FAILED)"
    echo
    echo "- Commit: \`$commit\`"
    [ -z "$uncommitted" ] || echo "- **With uncommitted changes**, so this does not describe that commit"
    echo "- Finished: $(date -u '+%Y-%m-%d %H:%M UTC')"
    echo "- Where: $([ "${CLAUDE_CODE_REMOTE:-}" = true ] && echo 'cloud session' || echo laptop)"
    echo
    echo "| Check | Result | Time |"
    echo "| --- | --- | --- |"
    for result in "$LOGS"/*.result; do
      read -r outcome took <"$result"
      echo "| $(basename "$result" .result) | $outcome | $took |"
    done
    echo
    echo '```'
    echo "$counts"
    echo '```'
  } >"$report"
  echo "Results saved to $report."
fi
if [ -n "$failed" ]; then
  for name in $failed; do
    echo
    # CI has nowhere to go and read the rest.
    if [ "${GITHUB_ACTIONS:-}" = true ]; then
      echo "--- $name failed:"
      cat "$LOGS/$name.log"
    else
      echo "--- $name failed; the end of $LOGS/$name.log:"
      tail -n 40 "$LOGS/$name.log"
    fi
  done
  exit 1
fi
echo "All passed. Logs are in $LOGS."
