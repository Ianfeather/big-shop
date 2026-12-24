# Database migrations

To write one, add `NNN_name.sql` to `migrations/`, open a PR and merge.
**Production gets it from the deploy, not by hand**: `deploy-api.yml` runs
`scripts/migrate-prod.sh` just before `flyctl deploy`. It applies every file the
database's `schema_migration` ledger does not list, and a failure stops the deploy.

This exists because production once ran for a day without a migration the code
needed. No test could have caught that: every other environment builds its schema
from `migrations/*.sql` at the same commit as the code.

## Rules

The runner enforces the first two, and fails loudly rather than guessing.

- **Never edit an applied migration.** The ledger stores each file's SHA-256, and
  the runner stops if one has changed. Correct a mistake with a new migration.
- **Never number one below the highest already applied.** It would build a schema no
  fresh database passes through. This bites when two branches add the same number:
  renumber yours.
- **A destructive migration is two releases.** Migrations run before the deploy, so
  the old code briefly runs against the new schema. Ship the code that stops using
  a column first, and drop the column in a later release.

## Running it by hand

```bash
scripts/migrate-prod.sh --dry-run          # what is pending on production; applies nothing
cd api && go run . migrate --dry-run       # the same for a local database
```

The first needs production credentials, which cloud sessions don't have. It runs a
pinned Go toolchain in a container; `MIGRATE_GO=host` uses the host's, as the deploy
workflow does. A database older than the ledger must be adopted with
`--baseline <filename>` before the runner will touch it.

## The local database

**The dev volume is a cache, not a store of record**: `migrations/*.sql`, the seed
and a dump on the host can rebuild it. You should never need `docker compose down -v`
to get a current schema.

- **A new volume** replays every migration and then
  `docker/mysql-seed/dev-seed.sql`, through `docker/mysql-init/01-migrate-and-seed.sh`,
  and writes the ledger. This runs once in a volume's life.
- **A volume that is behind** is repaired by `scripts/ensure-db-current.sh`, which
  `dev:full` and `sync-from-prod.sh` run first. It dumps the data, recreates the
  volume, replays the migrations and restores the data.
- **A migration that rewrites rows** (`022`, `023`, `029` and `031`, for example) is
  the case that still needs you. The restore puts your old rows back unchanged. The
  script warns, and the fix is `scripts/sync-from-prod.sh`.
- **If the restore fails**, the database is rebuilt clean and the dump is kept and
  named.

**If the `db` container is unhealthy, a migration failed or is missing.** The replay
continues past errors, then compares them with
`docker/mysql-init/expected-migration-errors.txt`, the few early statements that
cannot apply to an empty schema. Anything else sets
`bigshop._migration_status.ok = 0`. The healthcheck reads that row, and compares the
ledger with `migrations/`, so `api` never starts against a wrong schema. Fix the
migration and run `npm run dev:full` again; the volume has to be recreated, and that
does it.
