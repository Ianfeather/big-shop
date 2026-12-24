#!/bin/bash
# Builds the test database in the empty TiDB that docker/test-db.compose.yml
# starts, from the same scripts the local MySQL is built from.
set -euo pipefail

INIT=/docker-entrypoint-initdb.d

# Those scripts expect a local server. This points their client at TiDB.
printf '[client]\nhost=tidb\nport=4000\nprotocol=tcp\n' >/root/.my.cnf

# TiDB starts with no root password.
for attempt in $(seq 1 60); do
  mysql -uroot -e "ALTER USER root IDENTIFIED BY '$MYSQL_ROOT_PASSWORD'" 2>/tmp/error && break
  if [ "$attempt" = 60 ]; then
    echo "TiDB did not answer: $(cat /tmp/error)"
    exit 1
  fi
  sleep 0.5
done

bash "$INIT/01-migrate-and-seed.sh"
export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
mysql -uroot <"$INIT/02-api-user.sql"

# 01 exits 0 when a migration fails, and leaves its verdict here instead.
[ "$(mysql -uroot -N -B -e 'SELECT ok FROM bigshop._migration_status WHERE id = 1')" = 1 ]
