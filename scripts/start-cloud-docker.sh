#!/usr/bin/env bash
# Starts Docker in a cloud session, where nothing else does. Does nothing if it
# is already running.
set -euo pipefail

docker info >/dev/null 2>&1 && exit 0

log=/tmp/bigshop-dev/dockerd.log
mkdir -p "$(dirname "$log")"
echo "Starting Docker..."
setsid dockerd >"$log" 2>&1 </dev/null &
for _ in $(seq 1 30); do
  docker info >/dev/null 2>&1 && exit 0
  sleep 1
done
echo "Docker did not start - see $log" >&2
exit 1
