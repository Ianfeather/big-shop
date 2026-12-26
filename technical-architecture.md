# Technical Architecture

For product/domain vocabulary (Account, Recipe, Shopping List, etc.), see [CONTEXT.md](./CONTEXT.md).

## Architecture Overview

Big Shop is a recipe management and meal planning application with a hybrid Next.js frontend and Go API backend:

- **Frontend**: Next.js 16 / React 19 with Auth0 authentication
- **Backend**: Go API deployed as a container on Fly.io, proxied by Netlify
- **Database**: TiDB (MySQL-compatible) for production, local MySQL for development
- **Deployment**: Netlify for the site, Fly.io for the API, both automatic from git
- **AI**: OpenAI GPT-4 Vision (recipe image extraction) + `gpt-5.6-terra` (Dave chat assistant)

### Key Components

- `pages/`: Next.js pages with file-based routing
- `components/`: Reusable React components organized by feature
- `hooks/`: Custom React hooks for shared logic
- `api/`: Go API with JWT authentication
- `migrations/`: SQL database schema migrations
- `mocks/`: JSON files for local development without API
- `pages/api/`: Next.js serverless API routes (image recognition, Dave chat, recipe import)

### Authentication Flow

The app uses Auth0 for authentication:
- Public route: `/` (landing page)
- All other routes require authentication
- Signed-in calls go through `hooks/use-api.ts`, which wraps `lib/api-client.ts` and
  fetches a token for every request. The few that need more control than that, such as
  `components/session-guard` and the Dave panel, call `getAccessTokenSilently()`
  themselves
- For local development, set `DISABLE_AUTH=true` in `.env.local`

## Go API Structure

Located in `api/`:
- `main.go`: entry point, TiDB connection, Negroni router setup. `main()` branches three
  ways on `os.Args[1]`: `openapi` prints the spec and exits, `serve` (or its older alias
  `dev`) runs a plain `http.Server` on `:8080` — which is what both local development
  *and* the production container on Fly run — and the default is `lambda.Start`, still
  deployed to Netlify Functions during the migration's cooling-off period
  ([spec](./specs/completed/api-hosting-migration.md) Phase 5 deletes it)
- `basePath` / `lambdaBasePath` (`main.go`): the server registers routes under
  `/api/bigshop`, which is also the OpenAPI server URL — Netlify rewrites that path to
  the Fly origin with `status = 200`, so the API stays same-origin to the browser. The
  Lambda goes on registering under `/.netlify/functions/recipes`, because Netlify routes
  to a function by the function's own path; that is what keeps it a working rollback
  target during the cooling-off period
- `Dockerfile`: production image (static binary on distroless, non-root) — distinct from
  `Dockerfile.dev`, the toolchain-plus-`air` image `docker-compose.yml` builds
- `fly.toml`: always-on `shared-cpu-1x`/512MB machines in `fra`. Two containers per
  Machine, defined in `machine_config.json`: the API and an OpenTelemetry Collector
  sidecar. **A container receives only the secrets its `secrets` array names** —
  `fly secrets set` alone is not enough, and a missing declaration fails silently
- `machine_config.json` / `otel-collector.yaml`: the sidecar definition and the
  collector's config, delivered as a real file via per-container `files`
- `internal/pkg/app/app.go`: App struct, JWT middleware, all route definitions (`GetRouter`)
- `internal/pkg/app/*.go`: Feature handlers
- `internal/pkg/telemetry/`: OpenTelemetry setup (`telemetry.go`) and the HTTP
  instrumentation (`http.go`)

### Observability

Traces, metrics and logs go out over OTLP/HTTP to whatever
`OTEL_EXPORTER_OTLP_ENDPOINT` names — `grafana/otel-lgtm` locally, an OTel
Collector sidecar on Fly in production. **An unset endpoint disables the SDK
entirely**, which is what `go test`, the Lambda path and the e2e stack get.
Decisions: [ADR-0007](./docs/adr/0007-observability-otel-grafana-cloud.md);
what telemetry deliberately omits: [ADR-0008](./docs/adr/0008-what-telemetry-does-not-carry.md).

Three things about the wiring are easy to break by tidying:

- **`telemetry.Setup` runs before the DB is opened** in `main.go`'s `init()`.
  `otelsql` captures the tracer provider at `Open`, so setting up afterwards
  leaves every query span going to the no-op provider — instrumentation that
  looks present and emits nothing.
- **`otelsql` only spans a query whose context already carries one**
  (`SpanFilter` in `main.go`). Most of the service layer still calls
  `db.Query` rather than `QueryContext`, and those would otherwise become
  *root* spans — rootless single-span traces by the thousand. A route lights
  up when its context is threaded through, and stays silent until then.
- **`DisableErrSkip`** is set because `driver.ErrSkip` is not a failure: it is
  how `database/sql` and the driver negotiate the fast path. Left recorded,
  every query span carries `STATUS_CODE_ERROR`.

Instrumentation covers every registered route except the health check
(`isTracedRoute` in `telemetry/http.go`), labelled by the path template the router
registered rather than the raw path, so no Recipe slug reaches a span name or a
metric label.

**Route list**: routes are registered in `internal/pkg/app/app.go`'s `GetRouter`, using [Huma](https://github.com/danielgtaylor/huma) (`humamux`, on top of the same `gorilla/mux` router) so each operation's request/response types double as its OpenAPI schema - no separate hand-maintained doc to drift. The generated spec is committed at [`docs/openapi.yaml`](./docs/openapi.yaml); regenerate it with `cd api && go run . openapi > ../docs/openapi.yaml` (no DB needed - route registration never touches it). `.github/workflows/ci.yml`'s `go` job fails if the committed spec is stale relative to `app.go` (it used to be `build.sh`, i.e. only during a Netlify deploy). All routes except `/health` require Auth0 JWT validation, against a JWKS held in process for 5 minutes by `go-jwt-middleware` v2's `jwks.CachingProvider` (built once, in `GetRouter` - it used to be fetched over HTTPS on every request). `userMiddleware` takes the `sub` claim and puts a **`common.Caller`** in the request context; handlers read it with `callerFrom(ctx)`. A `Caller` carries the user ID and resolves that user's Account **lazily**, at most once per request - so a route that never needs an Account (`/tags`, `/units`, `/ingredients`, `/user`, `/invites`) still makes no lookup at all, while `POST /shopping-list` makes one instead of nine.

### API Testing
For authenticated endpoints, copy the `Authorization` header from browser dev tools — no established curl/Postman workflow exists yet.

## Next.js API Routes (pages/api/)

| Route | File | Purpose |
|-------|------|---------|
| `/api/recipe-image` | `recipe-image.ts` | Starts reading one photo and answers `{ id }`. The model works in the background at OpenAI, because Netlify cuts a request off at 30 seconds. The result is every recipe in the photo, each with `doubts`: the amounts that were hard to read. A `mode=method` form field switches it to Method Import — same upload and auth, but only the method is read out of the photo, and the canonical Ingredient/Unit lookup is skipped. `mode=inventory` reads the food in a photo of a fridge or cupboard instead (`lib/inventory/extract.ts`), and the result is `{ items }` with no recipes. Requires a valid token |
| `/api/recipe-image/result` | `recipe-image/result.ts` | How that reading is getting on, which `hooks/use-photo-import.ts` polls for. Requires a valid token |
| `/api/parse-recipe-url` | `parse-recipe-url.js` | Fetches a recipe URL, reduces the page to the recipe (`lib/recipe-import/url.js`: a YouTube video's title and description, else schema.org JSON-LD where present, else the page's visible text) and makes one LLM call to extract name/ingredients/method/vegetarian-ness — works against any recipe site, replacing the older per-site DOM-selector-plus-regex scrapers (formerly `pages/api/third-parties/*`, now deleted). 422s rather than returning a recipe with no ingredients. Requires a valid token. Like the two routes below, it stops itself after 25 seconds, so that the cook gets a message rather than Netlify's error (`lib/recipe-import/deadline.ts`) |
| `/api/parse-recipe-text` | `parse-recipe-text.js` | LLM-parses freeform multiline ingredient text (Manual Entry's bulk paste box) into structured ingredient lines. Requires a valid token |
| `/api/parse-method-url` | `parse-method-url.ts` | Method Import from a link: same page reduction as `/api/parse-recipe-url`, but one LLM call for the method alone (`extractMethod`), no canonical-name lookup, and it accepts a page with no ingredient list. 422s rather than returning an empty method. Requires a valid token |
| `/api/dave/chat` | `dave/chat.js` | `gpt-5.6-terra` chat with tool calling (find Recipes, propose a Meal Plan, find new recipes on the web, change the Shopping List). The web search is a separate Responses API call (`lib/dave/new-recipes.ts`), at most one a message, billed per search, that runs in the background at OpenAI Reads the Shopping List first and gives it to the model with every message. Requires a valid token |
| `/api/dave/search` | `dave/search.ts` | The result of a web search Dave started, which his panel polls for. In the background because Netlify cuts a request off at 30 seconds. Checks that each page can be imported before returning it. Requires a valid token |
| `/api/dave/apply` | `dave/apply.ts` | Runs Dave's list-changing tools for a button in his panel (Add to list, Undo), without the model. Requires a valid token |

The New Recipe page sends each photo separately, three at a time (`hooks/use-photo-drafts.ts`), and keeps the photos and unsaved drafts in IndexedDB (`lib/photo-drafts-store.ts`).

## Database Schema

Production: TiDB (MySQL-compatible). There is no consolidated schema file, so `migrations/*.sql` is the authoritative source for exact columns/constraints.

**Migrations are applied by the deploy, not by hand.** `.github/workflows/deploy-api.yml` runs `scripts/migrate-prod.sh` immediately before `flyctl deploy`, which applies every file the database has not recorded in its `schema_migration` ledger. Until 2026-08-28 this said "applied manually, in order", and that is what broke the Recipe view: #133 shipped a query selecting `recipe.featured` while migration 042 that adds the column sat unapplied, and every `GET /recipe/{id}` answered 500 for a day. See `api/internal/pkg/migrate` for the runner and why no test could have caught it.

Two consequences worth knowing before writing a migration:

- **A destructive change is two releases.** Migrating before deploying means the schema is never behind the code, at the cost of the mirror case: between the migration and the release, the *old* code runs against the *new* schema. Adding a column is safe; dropping one the running code still reads is not. Ship the code that stops using it, then the migration that removes it.
- **An applied migration is immutable.** The ledger stores each file's SHA-256, and the runner refuses to continue if a file that has already been applied has since changed. Correct a mistake with a new migration.

| Table | Purpose |
|-------|---------|
| `recipe` | Recipe records (id, name, slug, remote_url, account_id), plus `serves`, how many people its quantities feed (2 unless somebody says) |
| `ingredient` | Canonical ingredient names, plus `base_unit_id` (what its Amounts are added up in), `display_unit_id` (what a Shopping List shows them as) and `pantry_staple` (grouped away on the Shopping List by default — see CONTEXT.md's Pantry Staple) |
| `ingredient_unit_size` | How much one `<unit>` of an `<ingredient>` is, in that ingredient's base unit — average weight, pack size and density are all this one relation (see [ADR-0004](./docs/adr/0004-unit-size-as-one-relation.md)) |
| `unit` | Measurement units (gram, litre, teaspoon, packet, etc.), each with a `kind` (weight/volume/relative), a `factor` for Absolute Units, and an optional `default_size` |
| `part` | Recipe ↔ ingredient join (recipe_id, ingredient_id, unit_id, quantity) |
| `tag` | Recipe tags (Vegetarian, Batch Cook, etc.) |
| `recipe_tag` | Recipe ↔ tag join |
| `department` | Ingredient categories (vegetables, meat and fish, other) |
| `ingredient_department` | Ingredient ↔ department join |
| `list` | Shopping list items (account_id, name, quantity, unit, is_bought, department) |
| `list_recipe` | The Recipes on each Account's Shopping List and the number of people each is being shopped for. `list` cannot say either: its rows are combined, and name only the first Recipe that contributed |
| `inventory_item` | What each Account has at home: one row per Ingredient per `location` (cupboard, fridge, freezer), with an optional quantity and unit. `updated_at` is when it was last changed; nothing reads it yet |
| `shopping_list_event` | Append-only log of shopping-list changes (only add_recipe and clear_list are written) — how often and how recently each Recipe was used, which Dave plans from |
| `account` | Shared account aggregate |
| `regular_item` | The non-recipe items each Account buys regularly, by name (see CONTEXT.md's Regular Item). Apart from `list` because clearing the list deletes its rows |
| `account_user` | User ↔ account join (user_id is Auth0 string ID) |
| `invite` | Email invitations with expiring tokens |
| `user` | One person, plus per-user flags: `onboarded` and `show_pantry_staples` (view preference — see CONTEXT.md's Pantry Staple). No longer the same thing as an Auth0 identity — see `user_identity` below |
| `user_identity` | Every Auth0 subject a person signs in with, aliased to one `user.id`. The indirection the multi-provider design rests on: two subjects can name one person, so signing in through a second provider does not mint a second, empty Account. The alias lives *above* `user` rather than beside it in `account_user`, because a great deal of shipped code assumes one human is one `user.id` — see `migrations/043_user_identity.sql` |
| `pending_link` | An account-link attempt in flight (token, `granted_subject`, `nonce_hash`, expiry). Written by `POST /link/start` and consumed by `POST /link/complete`; a row, rather than a signed stateless token, so that redemption can be genuinely single-use. Purged lazily on the write path — deliberately not on the redemption path, where it would mask an expiry. See `specs/completed/account-linking-recovery.md` |
| `consent_event` | **Append-only** record of analytics-consent decisions (user_id, analytics, policy_version, source, created_at). Never updated and never deleted: a withdrawal is a new row, because the question it answers is "what did they consent to, and when", including consents since withdrawn. Deliberately carries no IP address or user agent — see `migrations/034_consent_event.sql` |

## Component Structure

Components are organized by feature with index files:
- `components/layout/`: Page layout, header, Grid/Sidebar/MainContent wrappers
- `components/recipe/`: Individual recipe display and editing
- `components/recipe-form/`: Full recipe editor (ingredients, tags, image upload)
- `components/photo-drafts/`: Photo Import's unsaved Recipes, each beside its photo (see CONTEXT.md's Recipe Draft)
- `components/inventory/`: Your Kitchen's add form, list and photo reader (see CONTEXT.md's Inventory). Items read from photos live in component state until they are added, so leaving the page drops them
- `components/method-import/`: Fills an existing Recipe's Method from a link or a photo, rendered inside the recipe editor in edit mode only (see CONTEXT.md's Method Import)
- `components/recipe-list/`: Browsable/searchable list of user recipes
- `components/shopping-list/`: ShoppingList display + Recipes selector sub-components
- `components/identity/`: Auth0 login/logout/create account buttons
- `components/dave-panel/`: Dave, the AI meal planner, in a panel the header opens over any signed-in page. `DaveProvider` is mounted in `_app.tsx` *inside* `InnerApp`, so the conversation survives a change of page, and `useDave().turns` tells `pages/list.tsx` to re-read a list Dave may have changed. `/dave` redirects to it (`next.config.js`)
- `components/dave-chat/`: The messages and input inside that panel, with a `components/meal-plan/` or `components/recipe-suggestions/` card under a message that proposes a plan or new recipes. Import on a suggestion opens `/recipes/new?url=`, which fetches it
- `components/invite/`: Invite card for account sharing flow
- `components/consent-banner/`: The cookie banner, plus the `ConsentProvider`/`useCookieSettings()` pair that lets any page re-open it. Mounted in `_app.tsx` **outside `InnerApp`**, because `InnerApp` renders nothing until Auth0 resolves and the question is only ever asked on a logged-out page
- `components/consent-sync/`: Renders nothing. Carries a browser consent decision to `POST /consent` once there is an account to attach it to, and adopts the server's when that one is newer. Mounted *inside* `InnerApp`, being the half that needs auth
- `components/analytics/`: Renders nothing. Turns the consent decision into GA being loaded or not, and reports page views from an effect on the router's own state (deliberately *not* a `routeChangeComplete` listener — see the component)
- `components/button/`, `components/message/`, `components/svg/`: Shared UI primitives
- Each directory typically has `index.js` and a CSS module

### Rendering stored content safely

Recipe names, ingredient text and Method prose are **not user-authored** — they
arrive from LLM extraction of arbitrary third-party web pages, and an Account is
shared, so imported content renders in other people's browsers. The invariant
that keeps this safe is that **no rendering path may introduce raw HTML**:
React's escaping is the whole defence, `dangerouslySetInnerHTML` may take only
build-time constants, and the one place stored data becomes an attribute
(`RecipeLink`'s `remoteUrl` href) is scheme-tested.

Adding a markdown renderer for Dave, or rich-text Method, is the change that
would break it and needs sanitisation designed in rather than added after. The
full audit, the reasoning, and the commands to re-run it are in
[docs/stored-content-rendering.md](./docs/stored-content-rendering.md).

## Pages & Features

| Page | File | Purpose |
|------|------|---------|
| Landing | `pages/index.js` | Public page; login/register or "Start Building List" link |
| Shopping List | `pages/list.js` | Select recipes → auto-generate aggregated shopping list |
| Recipes | `pages/recipes/index.js` | View, edit, and curate recipe collection |
| New Recipe | `pages/recipes/new.js` | Add recipe via URL/photo/manual entry (see CONTEXT.md's Recipe Import) |
| Your Kitchen | `pages/kitchen.tsx` | What the Account has at home, typed in or read from photos (see CONTEXT.md's Inventory) |
| Account | `pages/account.js` | Invite others, manage members, accept/reject invitations |

## Custom Hooks

| Hook | Purpose |
|------|---------|
| `use-recipes.js` | Fetch all recipes for current user |
| `use-recipe.js` | Fetch single recipe by ID |
| `use-inventory.ts` | The Inventory, and the mutations that add, change and remove an item. Every one is answered with the whole Inventory, which replaces the cached copy |
| `use-viewport.js` | Track window width for responsive design |
| `use-local-storage-flag.ts` | A boolean view preference kept on the device, read through `useSyncExternalStore` so SSR and the first client render agree |
| `use-regulars.ts` | The Regular Items, and the mutations that add and remove one. Each is answered with all of them, which replaces the cached copy |
| `use-synced-flag.ts` | The same, but with the server as source of truth and localStorage as a cache that paints first |
| `use-consent.ts` | The analytics-consent decision: `unset` / `granted` / `denied`, where `unset` is what shows the banner and is deliberately not the same as `denied` |

## Data Fetching & Cache Invalidation

Server state goes through TanStack Query, with one `QueryClient` created per app
instance in `pages/_app.tsx`. No `staleTime` is configured, so the default of `0`
applies: cached data is stale the moment it arrives and any remount refetches.

**Every cached `queryKey` is defined in `lib/query-keys.ts`.** Keys have two
authors — the hook that reads one and the mutation that invalidates it — and a
key that drifts between the two fails silently: it simply stops invalidating.
The registry also normalises `queryKeys.recipe(id)` to a string, because reads
pass the router param (a string) while writes pass `Recipe.id` (a number), and
TanStack Query hashes keys structurally, so `['recipe', 5]` and `['recipe', '5']`
would be unrelated cache entries.

**When several concurrent calls share one hook instance, use each call's own
resolved value to tell whether it worked.** Never gate several `setState`s on one
shared success flag, because a different call may have set it. TanStack Query keeps
state per query, which is why it replaced `use-http`: there, three `get()`s sharing
one `response.ok` left pages empty after a reload under `reactStrictMode`.

### The convention

**Every mutation states its cache effect, including when that effect is
"nothing".** A mutation with no `onSuccess` should carry a comment saying why,
so the next reader can tell a decision from an oversight. Invalidate only what
the mutation actually changes on the server — this app re-renders plenty, and a
reflexive sweep trades silent staleness for pointless refetches.

**Do not rely on a redirect to refresh the cache.** Most mutations here navigate
afterwards, and a remount does refetch. But it serves the *stale* entry first
and refetches behind it, so the just-saved data is briefly missing or wrong —
and the coupling breaks the moment a mutation stops navigating.

| Mutation | Invalidates | Why |
|----------|-------------|-----|
| Save Recipe (`components/recipe-form/Form.tsx`) | `['recipes']`, `['units']`, plus `['recipe', id]` when editing | Summary list carries name/tags; a save upserts every Unit its ingredients reference (`addToCatalog`), so it can create one the cached list lacks |
| Save a photographed Recipe (`components/photo-drafts/draft-card.tsx`) | `['recipes']`, `['units']` | As above |
| Add, change or remove an Inventory Item (`hooks/use-inventory.ts`) | nothing refetched for `['inventory']`, which is set from the answer; adding also invalidates `['units']` and `['ingredients']` |
| Add a photographed Method to a saved Recipe (same file) | `['recipe', id]` | Only the Method changes |
| Delete Recipe (`Form.tsx`) | `['recipes']`; **removes** `['recipe', id]` | Removed rather than invalidated — refetching a deleted Recipe would 404. Removing is safe with an observer still mounted: it keeps rendering its last value rather than refetching |
| Add or remove a Regular Item (`hooks/use-regulars.ts`) | nothing refetched; `['regulars']` is set from the answer | Every change answers with all of them |
| Accept invite (`pages/account.tsx`) | *everything* (`invalidateQueries()`) | Accepting moves the user into a different Account, so every cached query describes the Account they just left |
| Reject invite (same file) | `['invites']` | The invite is deleted server-side |
| Send invite (same file) | nothing | `GET /invites` returns invites addressed to *this* user; sending one creates a row for someone else |
| Parse URL / photo / pasted text (`pages/recipes/new.tsx`, `Form.tsx`) | nothing | Extraction only. The Ingredients and Units an import introduces are created when the Recipe is saved, and it is the save that invalidates |
| Save user, complete onboarding (`pages/index.tsx`) | nothing | No cached query reads User state |
| Shopping List: buy, regenerate, change people, clear, add extra (`pages/list.tsx`) | nothing | See below |

`['tags']` is never invalidated: `GET /tags` reads the `tag` table, a fixed list
the app never inserts into. Saving a Recipe only writes `recipe_tag` join rows.

### Why the Shopping List is not in the cache

`pages/list.tsx` holds its state in `useState` rather than a query, deliberately:

- Nothing outside that page reads Shopping List data, so there is no second
  consumer to keep in sync — the problem a shared cache exists to solve. The
  staleness that motivated this convention (`['recipes']`, `['units']`) is real
  precisely because those *are* read from several places.
- The regenerate call returns the recomputed list, so the page already receives
  authoritative server state on every change that alters it.
- Buying an item and adding an Extra Item are deliberately optimistic. Through a
  cache that becomes the same optimistic write via `setQueryData` plus rollback
  plumbing, to reach the behaviour the local update already has.

Deleting a Recipe that is on the list needs no invalidation either: the list is
stored server-side by recipe id and re-read on mount, so it self-corrects.

## Environment Variables

**Development (`.env.development`):**
```
NEXT_PUBLIC_API_HOST=http://localhost:8080/api/bigshop
API_HOST_INTERNAL=http://localhost:8080/api/bigshop
NEXT_PUBLIC_AUTH0_DOMAIN=dev-x-n37k6b.eu.auth0.com
NEXT_PUBLIC_AUTH0_CLIENT_ID=HxkTOH3ZYxjbsgrVI4ii1CV2TQx7hk9G
NEXT_PUBLIC_AUTH0_AUDIENCE=https://big-shop-api
NEXT_PUBLIC_HOST=http://localhost:3000
DISABLE_AUTH=false
```

**Production (`.env.production`, overridden by Netlify's own environment variables):**
```
NEXT_PUBLIC_API_HOST=/api/bigshop
API_HOST_INTERNAL=https://big-shop-api.fly.dev/api/bigshop
NEXT_PUBLIC_AUTH0_DOMAIN=auth.bigshop.life
NEXT_PUBLIC_HOST=https://www.bigshop.life
```

`@next/env` never replaces a key already present in `process.env`, so anything set in the
Netlify UI wins over this file. That is what makes the UI the control surface and this the
default — and why rolling the API cutover back means changing the UI values, not this file.

### Script variables (`.env.tidb`)

Read by `scripts/lib/tidb-env.sh`, and therefore by `scripts/sync-from-prod.sh`,
`scripts/check-orphans.sh` and `scripts/backup-prod.sh`. Nothing in the running
application reads them — `@next/env` loads `.env`, `.env.local` and
`.env.<NODE_ENV>`, and `.env.tidb` is none of those.

| Variable | Default | Notes |
|---|---|---|
| `TIDB_HOST` | none — required | The same value `fly.toml`'s `[env]` gives the API |
| `TIDB_USER` | none — required | Same place. Several accounts use these variables and they are deliberately not interchangeable: the API connects as `<prefix>.api` ([four DML privileges on `bigshop`](./docs/api-database-user.md)), the deploy's migration step as `<prefix>.gh_migrate` ([DDL as well](./docs/ci-database-user.md)), the three read-only scripts in `scripts/` as `<prefix>.reporting` ([`SELECT` and nothing else](./docs/reporting-database-user.md)), and `backup-prod.sh`/`probe-charset-conversion.sh` as root, which they need. `scripts/lib/tidb-env.sh` picks between them: an exported `TIDB_USER` always wins, otherwise a script asks for its own role's variable (`TIDB_MIGRATE_USER`, `TIDB_READONLY_USER`) and falls back to `TIDB_USER` |
| `TIDB_PORT` | `4000` | TiDB Cloud's protocol port, not MySQL's `3306` |
| `TIDB_DB` | `bigshop` | |
| `ACCOUNT_ID` | none — asks | `sync-from-prod.sh` only; deliberately not defaulted to `1` |

**The file is committed, and that is the point.** A host, port, username and
database name identify an instance without opening it, so none of them is a
secret, and checking them in is what reduces every one of those scripts to a
single password prompt. The password is the secret and lives in none of this:
it is typed on each run, held in memory, and passed to the `mysql`/`mysqldump`/
Dumpling containers through their environment rather than on a command line the
host's process list would show. Exported environment variables override the
file, so a one-off run elsewhere edits nothing.

### Telemetry variables, and which of them are secret

Set in the Netlify UI, not committed. Three runtimes, three different shapes,
because the trust boundary is different in each.

| Variable | Read by | Secret? |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | the OTel SDK in the **Netlify functions** (`lib/telemetry/setup.ts`) | no, but pointless alone |
| `OTEL_EXPORTER_OTLP_HEADERS` | the same SDK — `Authorization=Basic <base64 of instanceID:token>` | **yes** |
| `NEXT_PUBLIC_FARO_COLLECTOR_URL` | Faro, in the **browser** (`lib/telemetry/faro.ts`) | no — see below |
| `FARO_APP_ID`, `FARO_STACK_ID` | `scripts/upload-sourcemaps.sh`, at **build time** | no |
| `FARO_API_KEY` | the same script | **yes** |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Google Analytics, in the **browser** (`lib/analytics/ga.ts`) | no — see below |

Two things worth stating plainly.

**The Faro collector URL is public by construction**, and its `NEXT_PUBLIC_`
prefix is correct rather than an oversight: every visitor's browser posts to it,
so it is in the bundle whatever we do. It embeds an app key, which is an
ingestion identifier and not a credential — it grants writing telemetry to one
Faro app and nothing else.

**The GA measurement id is public for the same reason, and its absence is the
off switch.** `lib/analytics/ga.ts` treats the presence of the variable as the
entire on/off decision, exactly as `faro.ts` treats its collector URL — so a
build without it loads no tag and makes no request to Google, which is what a
deploy preview and a laptop get. Unsetting it in Netlify is a complete
disable, with no code change. Note that this is only the *outer* switch: even
with the id set, nothing loads until a visitor accepts analytics
(`specs/completed/analytics-and-consent.md`).

**`OTEL_EXPORTER_OTLP_HEADERS` and `FARO_API_KEY` must never gain a
`NEXT_PUBLIC_` prefix.** Next inlines every such variable into the client
bundle, so prefixing either would publish a Grafana Cloud credential to every
visitor. This is the same trap `lib/api-host.ts` documents for
`API_HOST_INTERNAL`, with a worse payoff.

**Setting any of them requires a rebuild to take effect.** Netlify resolves
environment variables into the function bundle and the client bundle at *deploy*
time, so an existing deploy never picks up a variable added afterwards. This is
not obvious and has already cost one confused debugging session — see the Phase 4
notes in `specs/completed/observability.state.md`.

The Go API's telemetry is configured separately, as Fly secrets on the collector
sidecar rather than on the app — `docs/adr/0007-observability-otel-grafana-cloud.md`
and the Session 2 notes in the same state file.

### Email variables, and what happens when they are absent

Read by the Go API only (`internal/pkg/service/email`), so these are Fly
configuration rather than Netlify's.

| Variable | Read by | Secret? |
|---|---|---|
| `SENDGRID_API_KEY` | every send | **yes** |
| `SENDGRID_ASM_GROUP_ID` | onboarding email only — the SendGrid unsubscribe group | no |
| `SITE_URL` | link building in templates; defaults to `https://www.bigshop.life` | no |
| `ONBOARDING_EMAIL_ENABLED` | the switch for the onboarding sequence — **off unless explicitly `true`** | no |

**Their absence is the off switch, and it is a designed state rather than a
broken one.** With no `SENDGRID_API_KEY` nothing sends, nothing errors, and no
row is written to `email_send` — so the onboarding sequence begins correctly the
moment a key lands rather than having silently marked everyone as already
mailed. The key is read per call, never at startup, so the production image
boots and answers `/health` without it. See `specs/completed/email.md`, "When there is no
key".

**`SENDGRID_ASM_GROUP_ID` is a hard requirement for onboarding email
specifically.** Without it there is no unsubscribe link and no
`List-Unsubscribe` header, and
[ADR-0010](./docs/adr/0010-lifecycle-email-lawful-basis.md) rests the lawful
basis for sending it on both being present — so `SendLifecycle` declines to send
rather than delivering a message the basis does not cover. Transactional email
(the Account invite) sets no group and is unaffected, because transactional
email is deliberately not unsubscribable.

**`ONBOARDING_EMAIL_ENABLED` is the switch, and it is off.** The key, the sender
and the unsubscribe group are all live, so the sequence would otherwise start
mailing real people the moment it deployed. It gates the hourly ticker and the
welcome email sent on signup; it deliberately does not gate `send-test` (the
point of merging it switched off is being able to test it) or the Account invite
(transactional, and older than the programme). Before switching it on, see the
note in `fly.toml` about moving `email_launch.launched_at` forward if the gap
between deploying and enabling has grown long.

**Both secrets are a two-part change on Fly.** Under `machine_config.json` a
container receives only the secrets it declares, so `fly secrets set` alone
leaves the value absent at runtime with nothing reporting a problem — it must
also appear in the `api` container's `secrets` array. `fly.toml:36-46`
documents the trap at length.

### `NEXT_PUBLIC_HOST` is a fallback, not the app's origin

Every `NEXT_PUBLIC_*` value is inlined into the bundle at build time, so this one
says `https://www.bigshop.life` in *every* production-mode build — Netlify deploy
previews included. Using it as the origin meant a preview sent its Auth0
`redirect_uri` and its logout `returnTo` to the live site, and called
production's `/api/parse-recipe-url` and friends cross-origin. The browser now
reads `window.location.origin` via `lib/app-origin.ts`, and calls to this app's
own API routes use a relative path. `NEXT_PUBLIC_HOST` remains as the SSR
fallback and as `scripts/backfill-recipe-method.mjs`'s default web origin.

Full account, including the Auth0 allowlist entries that previews also need →
[docs/deploy-previews.md](./docs/deploy-previews.md).

### The two API host variables

They are the same value locally and deliberately different in production, and
getting them confused is the sharpest edge in the whole Fly migration.

| | Read by | Production value |
|---|---|---|
| `NEXT_PUBLIC_API_HOST` | `lib/api-client.ts`, in the **browser** | `/api/bigshop` — relative. Netlify rewrites it to the Fly origin (`netlify.toml`), so the API stays same-origin and there is no CORS |
| `API_HOST_INTERNAL` | `lib/authenticate.ts`, `lib/dave/tools.ts`, `lib/recipe-import/known-names.ts`, in **Netlify functions** | `https://big-shop-api.fly.dev/api/bigshop` — absolute, straight to Fly |

A relative URL has no origin to be relative to inside a Node process, so a server-side
caller left on `NEXT_PUBLIC_API_HOST` does not merely run slowly — it throws. All three
read it through `serverApiHost()` in [`lib/api-host.ts`](./lib/api-host.ts), which prefers
`API_HOST_INTERNAL` and falls back to `NEXT_PUBLIC_API_HOST` (that fallback is what keeps
local development and e2e working, where the public value is absolute anyway).

**`API_HOST_INTERNAL` must never gain a `NEXT_PUBLIC_` prefix.** Next.js inlines every
`NEXT_PUBLIC_*` variable into the client bundle at build time, which would publish the
unproxied origin to every visitor and undo the same-origin property.

**Server-side secrets (set in Netlify UI / local `.env.local`):**
- `TIDB_PASSWORD` — the database password, and the only part of the connection that is a
  secret. Host, port, username and database name are public identifiers and live in
  `fly.toml`'s `[env]`; the driver's query parameters are not configuration at all. See
  below.
- `OPENAI_API_KEY` — GPT-4 Vision + `gpt-5.6-terra`
- `SENDGRID_API_KEY` — Email invitations
- `TYPESAFE_API_KEY` — Jev, for Similar Recipes in Recipe Search. A Fly secret read by
  the Go API, not a Netlify one; unset (locally, CI, e2e) the feature is simply off
- `AUTH0_DOMAIN` / `AUTH0_AUDIENCE` — Go JWT validation. `AUTH0_DOMAIN` is
  `auth.bigshop.life`, the custom domain, because that is what issues the tokens;
  it must match the browser's `NEXT_PUBLIC_AUTH0_DOMAIN` or every authenticated
  request 401s. Both live in `fly.toml`'s `[env]`, not the Netlify UI.
- `AUTH0_TENANT_DOMAIN` — the **canonical** tenant domain
  (`dev-x-n37k6b.eu.auth0.com`), used only for the Management API. **Now set**, in
  `api/fly.toml`'s `[env]` rather than as a secret — a domain name is not one. It became necessary when the tenant adopted the custom domain
  `auth.bigshop.life`: Auth0 requires the Management API `audience` to stay the
  canonical domain even behind a custom one, while `AUTH0_DOMAIN` has to become the
  custom domain so the Go API can validate the issuer of login tokens. Without this
  split the audience follows `AUTH0_DOMAIN` somewhere Auth0 rejects, and account
  deletion silently skips removing the Auth0 identity while still deleting every
  database row. See `service.auth0TenantDomain`.
- `AUTH0_MGMT_CLIENT_ID` / `AUTH0_MGMT_CLIENT_SECRET` — a machine-to-machine
  application authorised for the Auth0 Management API, used by account deletion to
  remove the identity a departing user logs in with. **Both unset means the Auth0 step
  is skipped**, which is what lets deletion work in dev, e2e and CI where no tenant is
  reachable — and, in production, would leave a working login for a deleted account.
  The skip records a warning on the request's span naming what is missing. See
  `service.DeleteAuth0User`.
- `INVITE_EMAIL_PEPPER` — the HMAC key `service.HashEmail` digests `invite.email` with.
  **Read server-side by the Go process, so it must never gain a `NEXT_PUBLIC_` prefix**;
  publishing it to the browser bundle would hand every visitor the one secret that stops
  a database dump being reversed by hashing a guessed address. Unset outside production,
  which degrades to a plain (unpeppered) digest — the right trade for a local stack with
  no real addresses in it, and it means no test needs a secret. Rotating it is not a
  one-way door: `invite` is never more than ~30 days deep because expired rows are purged
  lazily, so a rotation self-heals within a month. See `migrations/035_invite_email_hash.sql`.

#### The connection string, and why nobody writes one

**There is no `DSN` variable any more.** `api/dsn.go` builds the connection
string from components: `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_DB` and
`TIDB_TLS` from `fly.toml`'s `[env]` (and `docker-compose.yml` locally), plus the
`TIDB_PASSWORD` secret. The three query parameters below are **literals in that file**, not
configuration — none of them ever differed between the local stack and production, so
neither environment was ever choosing them.

That is a direct consequence of this section's previous form. It described the parameters as
load-bearing and left them in a hand-pasted secret, which is how production came to lose
`parseTime` on 2026-08-21 and answer 500 on every `GET /user` — `service.GetLatestConsent`
holds the codebase's only `time.Time` scan on a request path, so one route broke and nothing
else did. This table now documents what the program does rather than what an operator must
remember.

It also used to omit `tls=tidb`, which `main.go` required, so following it to rebuild the
DSN would have taken the API down rather than fixed it. TLS is now `TIDB_TLS`, and the
certificate's `ServerName` derives from `TIDB_HOST` instead of being a second copy of the
hostname.

| Parameter | Why |
| --- | --- |
| `parseTime=true` | `DATETIME`/`TIMESTAMP` columns scan into `time.Time` rather than `[]byte`. |
| `interpolateParams=true` | The driver interpolates arguments client-side instead of preparing them server-side. A parameterised query costs **two** blocking round trips as a server-side prepare (`COM_STMT_PREPARE`, wait, `COM_STMT_EXECUTE`, wait) and **one** interpolated. Measured on the local stack: `GET /shopping-list` 15.2 → 9.1 round trips, `POST /shopping-list` 50.8 → 29.4. |
| `collation=utf8mb4_general_ci` | **Pinned because of `interpolateParams`, not for its own sake.** Interpolation moves parameter escaping from TiDB into the driver, and the driver's guard against the multibyte escape-bypass charsets (`gbk`, `big5`, `sjis`, `cp932`, `gb2312`, `gb18030`) is `InterpolateParams && Collation != "" && unsafeCollations[Collation]`. Since driver v1.8 the collation defaults to *empty*, so leaving it unset silently disarms that guard. Drop this and the protection goes with it, with nothing visibly changing. |

**`multiStatements` must never be added.** Unlike an unsafe collation — which the driver
refuses outright, failing the process at startup — nothing stops `multiStatements` being
combined with `interpolateParams`, and it is the parameter that would turn any future
escaping defect into stacked statements.

One accepted consequence of `interpolateParams`: argument values now travel *inside* the
query text, so they appear in MySQL's general and slow-query logs and in TiDB Cloud's
slow-query UI. That includes invite tokens and email addresses
(`internal/pkg/service/invite.go`). Don't add statement-level logging to the API without
revisiting it. The full analysis is in `specs/completed/request-model-optimisations.md`.

**Fly secrets, read by the Go API only** (`fly secrets set …`, see the
[runbook](./docs/fly-migration-runbook.md)):
- `NETLIFY_PURGE_TOKEN` — a Netlify personal access token, used to purge the edge cache
- `NETLIFY_SITE_ID` — the Netlify site's API ID, sent with each purge

Both are **optional**. With either unset the purger is a no-op — which is what local
development, e2e and CI run as — and `/units` simply falls back to expiring on its
`s-maxage`. See Caching below.

## Caching

Every API response carries a `Cache-Control` header. The default, set by middleware in
`internal/pkg/app/app.go` ahead of everything else in the negroni stack, is
`private, no-store`; 22 of the 25 registered operations are account-scoped and want exactly
that, and so does anything added later.

Three routes override it, each differently — the reasoning is in
[ADR-0009](./docs/adr/0009-edge-caching-the-global-catalogs.md) and the audit that produced
it is board item #44:

| Route | `Cache-Control` | Notes |
|---|---|---|
| `GET /tags` | `public, max-age=0, s-maxage=86400` | `tag` is seeded by migration and never written to, so nothing purges it |
| `GET /units` | `public, max-age=0, s-maxage=300` | Also `Netlify-Cache-Tag: units`. Purged on Recipe create/edit, since both can coin a Unit |
| `GET /ingredients` | `public, max-age=0, s-maxage=300` | Also `Netlify-Cache-Tag: ingredients`. Purged with `/units`, since a save can coin an Ingredient too |

Netlify does not cache proxied responses without a cache header, so before this the edge
cached nothing and every catalog read crossed to Frankfurt.

**`public` must never reach an account-scoped route** — `Authorization` is not part of
Netlify's cache key, so one Account's response would be served to the next caller.
`TestOnlyTheGlobalCatalogsOverrideTheDefault` walks the registered operations and fails if
the set of overriding routes grows.

The purge itself (`internal/pkg/purge`) is asynchronous, best-effort and **must never fail
a Recipe save**. It also coalesces: Netlify 429s a tag purged more than twice in five
seconds, which a burst of saves or a `scripts/backfill-recipe-method.mjs` re-run would
otherwise hit. The `s-maxage` is what makes a missed purge self-heal.

### The second catalog cache, in process

`service.Catalogs` (`internal/pkg/service/catalog_cache.go`) holds the Unit and Ingredient
catalogs in the API's own memory, behind a 5-minute TTL. Both are *global* rather than
account-scoped and were re-read in full on every shopping-list request — three round trips
that grew with the size of the catalog rather than with the user's list.

**This is a different cache from the edge one above, over the same data, and the two must
be invalidated together.** The edge copy serves clients; this one serves the API's own
combining logic. Clearing one and not the other is the quiet failure: a Unit coined by an
import would be visible to the client while the Shopping List went on combining without it,
which reads as a combining bug. So both are cleared from **one** call site,
`app.purgeUnitsCache()`, called after a Recipe create or edit — the only writes this
process makes to `unit` and `ingredient`. Delete is deliberately not wired, in both cases.

Caching it in process is only correct because ADR-0006 made this a single long-lived
server. On Lambda each warm container held its own copy, so an invalidation could only ever
reach the one that served the write.

The TTL is the backstop for writes that never reach this process at all — a migration, a
hand-edit in the TiDB console, `scripts/sync-from-prod.sh`. Five minutes matches the
`s-maxage` on `/units`, so both caches over the same data have the same worst case.

## The database connection pool

`configurePool` in `main.go` sets it deliberately; before, nothing was set and
`database/sql`'s defaults applied — notably **`MaxIdleConns` of 2**, which was defensible
while every container was a short-lived Lambda and is not now.

| | Value | Chosen against |
|---|---|---|
| `SetMaxOpenConns` | 20 | A TiDB Cloud Starter cluster allows **400 concurrent connections** across everything that connects to it (5,000 only with a spending limit set, which this project has not). One always-on machine taking 20 leaves 95% for the console, the SQL editor and `sync-from-prod.sh` |
| `SetMaxIdleConns` | 8 | Above the fan-out of the widest request (`POST /shopping-list` runs four reads concurrently, more when the catalogs are cold), so concurrency does not churn connections. A TLS MySQL connection costs ~5.0 round trips to establish |
| `SetConnMaxLifetime` | 5 min | TiDB Serverless is reached through a gateway that can drop an idle connection without the client noticing; a capped lifetime bounds how long such a connection can sit in the pool |
| `warmConns` | 3 | The same three-connection fan-out. The lifetime closes idle connections too, so without this a quiet five minutes empties the pool and the next request waits for the handshakes |

`ConnMaxIdleTime` is deliberately left unset — holding a warm connection through a quiet
period is the point.

`internal/pkg/dbwarm` keeps those three open, in `serve` mode only. Once a second it counts
the pool, which sends nothing, and opens replacements for whatever has expired. It does not
ping, and it does not extend the lifetime. It stands aside while any connection is in use,
and backs off to one attempt a minute while the database is down.

`db.Stats()` is exported as OTel metrics via `otelsql.RegisterDBStatsMetrics`, so those
numbers can be checked rather than assumed: `OpenConnections` approaching 20, or a
`WaitCount` above zero, is the signal that the ceiling is too low. Registration happens
after `telemetry.Setup`, for the same reason `otelsql.Open` does — before it, the global
meter provider is still the no-op one and the metrics silently go nowhere.

## Deployment

Two independent pipelines, one per deployable — an accepted consequence of
[ADR-0006](./docs/adr/0006-go-api-leaves-netlify-functions.md).

**Next.js site — Netlify**, automatically on git push.
- Build command: `./build.sh`, which is now just `npm run package`
- Publish directory: `.next`
- Next.js Runtime: `@netlify/plugin-nextjs` v5 (pinned as a devDependency so
  `netlify.toml`'s `[[plugins]]` entry resolves during the deploy build). v5 is
  required for Next.js 13.5+; the v4 runtime only supported Next.js 10–13.4
- Environment: Node 22 (`.node-version`, matching both CI workflows; Next.js 16 requires >=20.9.0). **No Go** — this build compiles none
- `netlify.toml` no longer pins `GO_VERSION`. It was kept through the Fly
  cutover's cooling-off period because Netlify went on compiling the Lambda in
  `netlify-functions/recipes` as the rollback target; that entry point and its
  `aws-lambda-go` dependencies are now deleted, so there is nothing left for
  Netlify to build and no toolchain to pin

**Go API — Fly.io** (`big-shop-api`, region `fra`), by
`.github/workflows/deploy-api.yml` on push to `master`.
- Gated on the CI workflow succeeding, so a commit that fails `go test` or a drift
  check is never deployed
- Config: `api/fly.toml`; image: `api/Dockerfile`
- Needs a `FLY_API_TOKEN` repository secret; `TIDB_PASSWORD`, `SENDGRID_API_KEY`,
  `INVITE_EMAIL_PEPPER`, `AUTH0_MGMT_CLIENT_ID`, `AUTH0_MGMT_CLIENT_SECRET` and
  `TYPESAFE_API_KEY` are Fly secrets, `AUTH0_DOMAIN`/`AUTH0_AUDIENCE` are in `fly.toml`'s `[env]`
- Reached from the browser through a Netlify `status = 200` rewrite, so it stays
  same-origin. Server-side callers address it directly
- First-time setup, cutover and rollback:
  [`docs/fly-migration-runbook.md`](./docs/fly-migration-runbook.md)

## Key Dependencies

**Frontend:** `next@16`, `react@19`, `@tanstack/react-query`, `@auth0/auth0-react@2`, `openai`, `@netlify/blobs`

**Backend (Go):** `gorilla/mux`, `auth0/go-jwt-middleware/v2` (with `go-jose.v2`, which it brings and the tests mint tokens with), `aws/aws-lambda-go`, `go-sql-driver/mysql`, `sendgrid/sendgrid-go`, `urfave/negroni`
