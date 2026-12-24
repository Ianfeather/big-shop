#!/usr/bin/env bash
# Every automated check a change has to pass before it is merged, in one
# command. The list, and what is left for a person to look at, is in
# .claude/skills/verify-big-shop/SKILL.md.
#
#   scripts/verify.sh [name]     everything, with the results saved to
#                                verifications/<name>/checks.md. The name says
#                                what the change is; it defaults to the branch.
#   scripts/verify.sh checks     everything that needs no running app
#   scripts/verify.sh e2e        only the Playwright suite
#
# The last two are for use while working, and save no results.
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
  checks | e2e) what="$1" ;;
  *) name="${1:-$(git branch --show-current | sed 's|.*/||')}" ;;
esac
if [ "$what" = all ] && ! [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "usage: $0 [name | checks | e2e]" >&2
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

# --- The same checks as .github/workflows/ci.yml; keep the two in step. -------

scripts_executable() {
  local bad
  bad="$(git ls-files -s ':(glob)scripts/*.sh' | awk '$1 != "100755" { print $4 }')"
  [ -z "$bad" ] || { echo "Not executable in git: $bad"; return 1; }
}

go_format() {
  local bad
  bad="$(cd api && gofmt -l .)" || return 1
  [ -z "$bad" ] || { echo "Not gofmt'd: $bad"; return 1; }
}

# Twice because the database-backed tests sit behind a build tag.
go_vet() { (cd api && go vet ./... && go vet -tags dbtest ./...); }
go_test() { (cd api && go test ./... -race); }
go_db_test() { ./scripts/test-db.sh -race; }
openapi_drift() { diff -u docs/openapi.yaml <(cd api && go run . openapi); }
api_types_drift() { diff -u types/api.d.ts <(npx openapi-typescript docs/openapi.yaml); }

# Compared with what master is now, not when this clone last fetched it.
migrations() {
  git fetch --quiet origin master && ./scripts/check-migrations-append-only.sh origin/master
}

# --- The Playwright suite, always against a new database. ---------------------

e2e() {
  if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
    npm run test:e2e -- --trace off
    return
  fi

  # A cloud session cannot build the compose `api` image, so cloud-dev.sh runs
  # the stack, on the e2e compose project so that the dev database is untouched.
  # Its web and API ports are the dev ones: a running dev:cloud is replaced.
  local status=0
  COMPOSE_PROJECT_NAME="$(node e2e/instance.cjs COMPOSE_PROJECT_NAME)"
  DB_PORT="$(node e2e/instance.cjs DB_PORT)"
  export COMPOSE_PROJECT_NAME DB_PORT
  # As playwright.config.ts does for the stack it starts itself.
  export TYPESAFE_API_KEY=
  npm run test:e2e:stop
  ./scripts/cloud-dev.sh &&
    E2E_EXTERNAL_URL="http://localhost:${WEB_PORT:-3000}" \
      E2E_CHROMIUM=/opt/pw-browsers/chromium \
      npx playwright test --trace off || status=1
  ./scripts/cloud-dev.sh stop
  npm run test:e2e:stop
  return "$status"
}

# ------------------------------------------------------------------------------

if [ "$what" != e2e ]; then
  if ! command -v go >/dev/null; then
    echo "Go is not installed here. Run ./scripts/build-local.sh for these" >&2
    echo "checks in a container, then '$0 e2e'." >&2
    exit 1
  fi
  # `next build` rewrites the generated types that tsc reads, so those two take
  # turns. go vet and go test share a build cache and gain nothing by racing.
  {
    check typecheck npm run typecheck
    check build npm run build
  } &
  {
    check lint npm run lint
    check unit-tests npm run test
  } &
  {
    check go-format go_format
    check go-vet go_vet
    check go-tests go_test
    check go-db-tests go_db_test
    check openapi-drift openapi_drift
  } &
  {
    check scripts-mode scripts_executable
    check migrations migrations
    check api-types-drift api_types_drift
  } &
  wait
fi

# Alone, because its assertions have timeouts and the checks use every core.
[ "$what" = checks ] || check e2e e2e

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
    echo "--- $name failed; the end of $LOGS/$name.log:"
    tail -n 40 "$LOGS/$name.log"
  done
  exit 1
fi
echo "All passed. Logs are in $LOGS."
