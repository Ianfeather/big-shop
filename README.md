# Big Shop

Recipe management and shared shopping lists. The site is Next.js on Netlify, the
API is Go on Fly.io, and the database is TiDB (MySQL-compatible).

- [CONTEXT.md](./CONTEXT.md): what the product is, and its vocabulary
- [technical-architecture.md](./technical-architecture.md): how it's built
- [CLAUDE.md](./CLAUDE.md): the full development guide, including testing, pull
  requests and useful links

## running the app

You need Docker, and Node 22 (the version CI uses).

```bash
npm install
npm run dev:full
```

This starts MySQL, the Go API and Next.js together. The app is on
<http://localhost:3000> and the API on `http://localhost:8080/api/bigshop`. The
database is created and seeded with sample recipes on the first run.

Auth is switched off locally, so there is no login, and you can call the API
from curl or Postman without a token:

```bash
curl http://localhost:8080/api/bigshop/recipes
```

`npm run dev` starts Next.js alone, for when the API is already running.

### local db

```bash
docker compose exec db mysql -uroot -proot bigshop
```

To replace the sample recipes with your own from production, run
`scripts/sync-from-prod.sh`. See [docker/README.md](./docker/README.md).

## db migrations

Migrations are the numbered SQL files in [`migrations/`](./migrations). To add
one, create the next `NNN_name.sql` and open a pull request.

- **Production:** merging applies it. Once CI passes on `master`,
  [`deploy-api.yml`](./.github/workflows/deploy-api.yml) runs any pending
  migrations and then deploys the API. If a migration fails, the deploy stops.
- **Local:** `npm run dev:full` brings your database up to date. A migration that
  only rewrites existing rows won't change the ones you already have, so run
  `scripts/sync-from-prod.sh` to pick those changes up.

Never edit a migration that has already run. Correct it with a new one. The
other rules are in [CLAUDE.md](./CLAUDE.md#database-migrations).

## deploying

Merging to `master` deploys everything:

- Netlify builds and deploys the site.
- GitHub Actions applies migrations and deploys the API to Fly.io, once CI
  passes.

## backlog

The [bigshop Notion board](https://app.notion.com/p/87fae8a2ed054f2c874201e827639bd8)
shows what is queued (`backlog`), designed (`spec written`), being built
(`in development`) and shipped (`done`). See
[CLAUDE.md](./CLAUDE.md#tracking-work-the-notion-board) for how to work with it.
