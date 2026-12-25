# Local development

For everyday use, `npm run dev:full` on a laptop or `npm run dev:cloud` in a cloud
session is all you need. This is how they work, for when they don't. Database schema
and volume problems are in [migrations.md](./migrations.md).

## `npm run dev:full` (laptop)

Needs Docker running. `scripts/dev-full.sh` starts, then waits for the API's
`/health`:

- **`db`**: MySQL 8, migrated and seeded on first run.
- **`api`**: the Go binary's `serve` mode, the same one production runs, with
  `DISABLE_AUTH=true`. `air` rebuilds it when a `.go` file changes.
- **`lgtm`**: `grafana/otel-lgtm`, the local stand-in for Grafana Cloud
  ([ADR-0007](./adr/0007-observability-otel-grafana-cloud.md)). Grafana is on
  **3200**. Turn it off with `START_LGTM=false`; nothing waits for it.
- **Next.js** on the host, on port 3000, so fast refresh works.

Override ports with `DB_PORT`, `API_PORT`, `WEB_PORT`, `GRAFANA_PORT` and
`OTLP_HTTP_PORT`. A second worktree needs more than ports: see
[worktrees.md](./worktrees.md#multiple-worktrees-isolate-the-docker-compose-project).

You are `local-dev-user`, on account 1, with two sample recipes. To use your own
recipes from production instead, see [docker/README.md](../docker/README.md).

**If you restart `lgtm`, restart `next dev` too.** The Next.js exporter stops for good
after three failed flushes, which suits a Lambda and not a long-lived dev server. The
symptom is silence: no new traces, and nothing logged.

## `npm run dev:cloud` (cloud session)

`scripts/cloud-dev.sh` starts Docker if needed, then MySQL, the Go API and Next.js,
and returns once they answer. `npm run dev:cloud -- stop` stops them and keeps the
database.

The browser reaches the API at `/api/bigshop` on the same origin, through a Next.js
rewrite standing in for the Netlify proxy (`next.config.js`). It imitates only the
routing: not Netlify's 26-second limit, CDN caching or header changes, which still
need a [deploy preview](./deploy-previews.md). AI features need `OPENAI_API_KEY`,
which cloud sessions don't have.

`npm run test:e2e` fails in a cloud session because it builds the API image, and
processes inside a container cannot reach the VM's proxy. `scripts/verify.sh e2e`
runs the same specs, on a production build and TiDB instead of this stack. It stops
this one first, because the API's port is fixed.

## The API without Docker

```bash
cd api && go run . serve     # http://localhost:8080 (`dev` is an alias)
```

- Routes are under `/api/bigshop`, so `NEXT_PUBLIC_API_HOST` must end with it, as
  `.env.development` already does.
- It needs `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD` and `TIDB_DB`, and
  names any that are missing. Leave `TIDB_TLS` unset locally; it is `true` only for
  TiDB Cloud.
- It needs `DISABLE_AUTH=true`, with no `NEXT_PUBLIC_` prefix. Requests then run as
  `DEV_USER_ID` (default `local-dev-user`), which must exist in `account_user`.
  Without it, the API validates tokens against the real Auth0 tenant, which is
  impractical locally.

## Environment variables

Start from `.env.development`. The full reference is
[technical-architecture.md](../technical-architecture.md#environment-variables).

- Auth0 credentials, unless `DISABLE_AUTH` and `NEXT_PUBLIC_DISABLE_AUTH` are set.
- `OPENAI_API_KEY` for AI features, `SENDGRID_API_KEY` for email.
- `NEXT_PUBLIC_GA_MEASUREMENT_ID` loads Google Analytics, and only after a visitor
  accepts it. It belongs in production alone, and is **unset there too until someone
  deliberately sets it**. Without it no request reaches Google.

## Builds and checks

- `npm run package` is lint, typecheck and build. Netlify runs `./build.sh`, which is
  that plus the source map upload. It does no Go checks.
- `./scripts/build-local.sh` is `npm run package` plus CI's Go checks, inside the API
  container, for a machine without Go.
- Netlify deploys the site and `deploy-api.yml` deploys the API, separately. See
  [ADR-0006](./adr/0006-go-api-leaves-netlify-functions.md).
