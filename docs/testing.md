# Testing

[`verify-big-shop`](../.claude/skills/verify-big-shop/SKILL.md) is the list to run
before a merge. This is how each suite works and where a new test goes.

## Go

```bash
cd api && go test ./... -v     # logic, routing, auth; no Docker, no database
scripts/test-db.sh             # the same, plus the tests that need a real database
scripts/test-db.sh ./internal/pkg/service -run TestCopyFeaturedRecipe
```

**Anything whose correctness lives in SQL belongs in the second kind**: a query, a
constraint, a rollback, a handler's status for a row that is not there. Name the file
`*_db_test.go`, start it with `//go:build dbtest`, and call `dbtest.New(t)`. It
returns a connection to a database only that test can see, migrated and seeded.
`dbtest.AddPerson` makes somebody in an empty Account of their own. In
`internal/pkg/app`, `newTestAPI` puts the real router in front of it.

**A test that only matches the text of a query is not worth having.** It passes when
the SQL is wrong and fails when the SQL is reworded. Keep the kind without a database
for logic, and for what the code does when a statement fails.

**That database is TiDB**, not the MySQL that `dev:full` and `dev:cloud` use. The
version is production's, pinned in `docker/test-db.compose.yml`; when TiDB Cloud upgrades, move
the pin (`SELECT VERSION()` there says what it is). It is one in-memory node, so it
answers for what a statement does, not for deadlocks under load, speed or TiDB
Cloud's own settings.

The script uses a compose project and port of its own and removes them afterwards, so
it can run beside another stack. Tests connect as `bigshop_api` through
`dbconfig.DSN`, with production's privileges. Without a database they fail rather
than skip.

## Frontend (Vitest and React Testing Library)

`npm run test`, or `npm run test:watch`. Config is `vitest.config.js`. A test sits
next to the file it tests; `components/button/index.test.tsx` and
`hooks/use-viewport.test.ts` show the pattern.

**A test under `pages/` must be named `*.test.mts`.** Next.js treats every file there
with a `pageExtensions` extension (`tsx`, `ts`, `jsx`, `js`) as a route, and a test has
no default export, so the build fails with "Property 'default' is missing". `.mts` is
invisible to Next and still matched by Vitest, and `tsconfig.json` includes
`pages/**/*.mts` so it is type-checked. See `pages/api/parse-recipe-url.test.mts`.

**A helper module for an API route goes in `lib/`, never beside it under
`pages/api/`**, for the same reason. `lib/dave/tools.ts` is an example.

## End to end (Playwright)

```bash
npm run test:e2e         # laptop, headless
npm run test:e2e:debug   # laptop, headed and slowed down
scripts/verify.sh e2e    # cloud session
scripts/e2e.sh e2e/recipe.spec.ts   # cloud session, and any `playwright test` arguments
```

Config is `playwright.config.ts`, and specs are in `e2e/` with their own
`tsconfig.json`. It needs Docker, and no secrets.

**Run it whenever a change touches creating, editing or deleting recipes, or the
Shopping List.** Vitest won't catch what only shows up through the real API, such as
a wrong request content type.

It covers recipe create, edit and delete; the Shopping List; all three Recipe Import
Sources; tag filtering; Dave with the model stubbed; and every main page opening
without errors at desktop and phone size.

**A spec that touches the Shopping List must not run beside
`shopping-list.spec.ts`.** With `DISABLE_AUTH` the list is one mutable resource shared
by the whole account, and Playwright runs spec *files* in parallel. Serial mode only
protects a file from itself. `recipe-import.spec.ts` asserts on the captured save
payload for this reason, not on the rendered list.

**Import is tested without a model call.** Playwright intercepts
`/api/parse-recipe-url`, `/api/parse-recipe-text` and `/api/recipe-image` (and its
polling request, in `e2e/photos.ts`) and returns canned JSON. Keep all three Sources covered: Manual
Entry goes through `appendIngredients`, while URL and Photo set `initialRecipe`.

### Its stack

**There are two.** In CI and in cloud sessions, `scripts/e2e.sh` runs the suite on a
production build of the site, the compiled API and TiDB. On a laptop, `npm run test:e2e`
runs it on `dev:full`: `next dev`, the API's container and MySQL. So a warning that only
React's development build prints fails `pages.spec.ts` on a laptop and not in CI.

Both start from a new database every time. The rest is about the laptop's:

- **Every run starts from a new database.** `test:e2e` begins with `test:e2e:stop`,
  which removes the volumes. That is why a failure is worth investigating rather than
  re-running.
- **Every worktree has its own stack.** `e2e/instance.cjs` hashes the path into a
  project name and three ports (web `3900+`, database `4200+`, API `8980+`).
  **Any other `docker compose` call against it must go through
  `scripts/e2e-compose.sh`**, never a written-out project name.
- **If two worktrees get the same ports**, set `E2E_INSTANCE=<name>`.
  `playwright.config.ts` sets `PIN_PORTS=true`, so a taken port fails loudly instead
  of drifting to one nothing is connected to.
- **It runs without telemetry** (`START_LGTM=false` and an empty
  `OTEL_EXPORTER_OTLP_ENDPOINT`), because no spec asserts on it and the image is about
  1 GB.

## CI

`build-lint-test` and `go` (`ci.yml`) and `e2e` (`e2e.yml`) run on every pull request.
All three are required by the `required checks` repository ruleset. The `e2e` job
uploads an HTML report and, on failure, traces and the logs of the site, API and TiDB.

**The jobs run the same scripts you do**: `scripts/verify.sh web`, `scripts/verify.sh go`
and `scripts/e2e.sh`. Add a check to `verify.sh` and it is in CI.

**What makes them quick is in `.github/actions/`**: `node_modules`, the Next.js and Go
build caches, and the TiDB server are restored rather than made again. The build caches
are saved only by `ci.yml` on `master`, because a pull request can read `master`'s
caches and no other branch's. So a change to `package-lock.json` is slower until it
merges.

- **Renaming one of these jobs breaks the gate silently**, because the ruleset matches
  on the job name. Update the ruleset in the same change.
- **A new job is not required until it is added to the ruleset.** `deploy-api.yml`
  waits for the whole `CI` workflow, so a failing job that is not required lets the
  site deploy from a commit whose API does not.
- **The ruleset is not "strict"**: a branch need not be up to date with `master`.
- **It applies to direct pushes too**, so `git push origin master` is rejected and
  every commit needs a pull request, including one already on a local `master`.

## Evals

`npm run test:evals` runs `evals/run-evals.sh` against Dave. The app must already be
running on port 3000, with `OPENAI_API_KEY` set.
