#!/usr/bin/env bash
# Prepares a Claude Code cloud VM (a claude.ai/code session or a project
# thread) to work on this repo. Not for a laptop: it exits unless told it is in
# the cloud.
#
# It is called two ways:
#   - from the cloud environment's "Setup script" box, as
#     `bash <clone>/scripts/cloud-setup.sh --force`. That runs before Claude
#     starts, and before CLAUDE_CODE_REMOTE is set, hence --force. The result
#     is cached as a filesystem snapshot, for about two days.
#   - by Claude, when a session finds node_modules missing or out of date.
#
# Every step is best-effort and the script always exits 0: a non-zero setup
# script can stop the session starting, which is worse than a session that has
# to finish the install itself. Keep the total under five minutes, or the
# environment is not cached. See "Cloud sessions" in CLAUDE.md.

set -uo pipefail
cd "$(dirname "$0")/.." || exit 0

if [ "${1:-}" != "--force" ] && [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  echo "Not a cloud session - nothing to do. (--force overrides.)"
  exit 0
fi

warn() { echo "cloud-setup: $* - continuing without it" >&2; }

npm ci --no-audit --no-fund || warn "npm ci failed" &

(cd api && go mod download) || warn "go mod download failed" &

# Only the image is kept by the environment cache. The daemon and the container
# are processes, so each session starts its own.
(
  if ! docker info >/dev/null 2>&1; then
    (dockerd >/tmp/dockerd.log 2>&1 &)
    for _ in $(seq 1 20); do docker info >/dev/null 2>&1 && break; sleep 1; done
  fi
  timeout 180 docker pull -q mysql:8.0
) || warn "could not pull mysql:8.0" &

wait
echo "cloud-setup: done"
exit 0
