#!/bin/bash
# Builds the test database in the empty TiDB that docker/test-db.compose.yml
# starts, from the same scripts the local MySQL is built from.
#
# Needs a MySQL client, with MYSQL_HOST and MYSQL_TCP_PORT naming the server.
# scripts/lib/test-tidb.sh runs it, on the host or in the tidb-setup container.
set -euo pipefail

INIT="${INIT:-/docker-entrypoint-initdb.d}"

# TiDB starts with no root password.
for attempt in $(seq 1 150); do
  error="$(mysql -uroot -e "ALTER USER root IDENTIFIED BY '$MYSQL_ROOT_PASSWORD'" 2>&1)" && break
  if [ "$attempt" = 150 ]; then
    echo "TiDB did not answer: $error"
    exit 1
  fi
  sleep 0.2
done

bash "$INIT/01-migrate-and-seed.sh"
export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
mysql -uroot <"$INIT/02-api-user.sql"

# 01 exits 0 when a migration fails, and leaves its verdict here instead.
[ "$(mysql -uroot -N -B -e 'SELECT ok FROM bigshop._migration_status WHERE id = 1')" = 1 ]
