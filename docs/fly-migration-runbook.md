# Runbook: moving the Go API onto Fly.io

The operator half of [`specs/api-hosting-migration.md`](../specs/completed/api-hosting-migration.md).
Everything in this file needs credentials or a live deploy, so none of it is in the PR
that carries the code — the code is inert until these steps run.

Decisions and rationale: [ADR-0006](./adr/0006-go-api-leaves-netlify-functions.md).

**Historical.** This runbook records a cutover that has already happened, and its
rollback has since been retired deliberately — see step 7. At the time of writing, steps
1–4 stood up a second API that no client was using, and the Lambda went on serving
`/.netlify/functions/recipes` untouched, which is what made step 5 revertible.

---

## 0. Before you start

| You need | Why |
| --- | --- |
| A Fly.io account, `flyctl` installed (`brew install flyctl`), `fly auth login` | Steps 1–3 |
| The production TiDB password | Step 2 |
| The production `SENDGRID_API_KEY` | Step 2 — same place |
| Netlify dashboard access | Step 5 |
| GitHub repo admin | Steps 4 and 6 |

---

> **Every `fly` command below runs from `api/`.** `--config` only relocates the
> config *file*; the app root and the Docker build context still come from
> the working directory. Running these from the repository root would make the whole repo
> the build context and look for a `Dockerfile` there, which does not exist — and
> `fly launch` would helpfully detect the Next.js app instead. This is the same directory
> `.github/workflows/deploy-api.yml` sets as its `working-directory`.
>
> ```bash
> cd api
> ```

## 1. Create the app

```bash
fly apps create big-shop-api
```

Deliberately not `fly launch`. There is already a committed `fly.toml` and a `Dockerfile`,
so there is nothing to scaffold — and `fly launch` would run framework detection and offer
to rewrite the config, which is all downside here. `fly apps create` just registers the
name. It will ask which organisation to put it in if you belong to more than one.

The name is already `big-shop-api` in `fly.toml`, making the origin
`https://big-shop-api.fly.dev`. That hostname is also hardcoded in `netlify.toml`'s
rewrite, so if Fly refuses the name (they are globally unique), change **both** files
together.

## 2. Set the secrets

```bash
fly secrets set \
  TIDB_PASSWORD='<the production TiDB password>' \
  SENDGRID_API_KEY='<the production SendGrid key>'
```

**Only the password.** The host, port, username and database name are public
identifiers and are pinned in `fly.toml`'s `[env]`, and the driver's query
parameters are literals in `dsn.go`. This used to be a single `DSN` string
carrying all five, which is exactly how production lost `parseTime=true` and
answered 500 on every `GET /user` for a day — see that file's header.

`fly secrets set` normally triggers a release to roll the new values out; with no machines
created yet it simply stores them.

**Two optional extras, added after the migration** — the edge cache purge
([ADR-0009](./adr/0009-edge-caching-the-global-catalogs.md)):

```bash
fly secrets set \
  NETLIFY_PURGE_TOKEN='<a Netlify personal access token>' \
  NETLIFY_SITE_ID='<the site API ID, from Netlify: Site configuration → General>'
```

Leave them unset and the purger is a no-op: `GET /units` still gets its `Netlify-Cache-Tag`
and is still cached at the edge, it just expires on its own 5-minute `s-maxage` instead of
being invalidated when a Recipe save coins a Unit. Nothing fails, and nothing 500s — this
is deliberately a degradation rather than a dependency, which is why local development, e2e
and CI all run without them. Set them both or neither; one alone is treated as unset.

**One more, added by board item #59** — the pepper `service.HashEmail` digests
`invite.email` with, so that a database dump cannot be reversed by hashing a guessed
address (`migrations/035_invite_email_hash.sql`):

```bash
fly secrets set INVITE_EMAIL_PEPPER='<a long random string>'
```

**Set it before running the backfill, not after.** The backfill is a subcommand rather
than SQL, because MySQL has no HMAC function:

```bash
fly ssh console -a big-shop-api -C "/app/recipes hash-invite-emails"
```

Run against an empty pepper it produces plain digests that the peppered read path will
never match, silently orphaning every live invite. Not fatal — they expire within 30 days
and the lazy purge then removes them — but avoidable, and the ordering is free. The
subcommand is idempotent (a value that is already a 64-character hex digest is left
alone), so re-running it after fixing the order is safe.

Unlike the two above, leaving this unset is not a clean degradation: invites keep working,
but the digests become unpeppered, which is the protection the change exists for.

**And two for account deletion** (board item #59) — a machine-to-machine Auth0
application authorised for the Management API with the `delete:users` scope:

```bash
fly secrets set \
  AUTH0_MGMT_CLIENT_ID='<the M2M application's client id>' \
  AUTH0_MGMT_CLIENT_SECRET='<its client secret>'
```

**The tenant now has a custom domain (`auth.bigshop.life`), so `AUTH0_TENANT_DOMAIN`
is set** to the canonical `dev-x-n37k6b.eu.auth0.com` name. Auth0 requires the
Management API audience to remain the canonical domain even behind a custom one,
while `AUTH0_DOMAIN` must become the custom domain for login-token validation. The
code falls back to `AUTH0_DOMAIN` while the two are the same, which is why it was
unset until then.

**It is not a `fly secrets` value, despite appearing in this section.** A domain name
is a public identifier, so it lives in `fly.toml`'s `[env]` alongside `AUTH0_DOMAIN`
and `AUTH0_AUDIENCE` — in version control, where a deploy cannot forget it. It is
described here because this is where its consequences are, not because it is a secret.

**Leaving these unset is not a clean degradation, and this one matters.** Deletion still
runs and still deletes every database row, but it *skips* removing the Auth0 identity —
so the deleted user can still log in, resolving to nothing. That is precisely the failure
#59 was raised to fix. The skip is deliberate (it is what lets deletion work in dev, e2e
and CI, where no tenant is reachable) and it records a warning on the request's span
saying exactly which variable is missing, but nothing refuses the deletion.

Otherwise only `TIDB_PASSWORD`, `SENDGRID_API_KEY`, `INVITE_EMAIL_PEPPER`, `AUTH0_MGMT_CLIENT_ID` and `AUTH0_MGMT_CLIENT_SECRET`. `AUTH0_DOMAIN` and `AUTH0_AUDIENCE` are public
identifiers and are already
pinned in `fly.toml`'s `[env]` block — deliberately, because getting them wrong does not
fail loudly: with `AUTH0_DOMAIN` unset the JWKS fetch goes to `https:///.well-known/jwks.json`
and every authenticated route rejects while `/health` stays green.

**`DISABLE_AUTH` must never be set on this app.** It makes the API resolve every request to
a fixed dev user without validating a token. The API refuses to start with it set in
production, so a deploy that adds it fails and Fly keeps the previous release.

Confirm with `fly secrets list` — it shows names and digests, never values.

## 3. Deploy and check it in isolation

```bash
# --remote-only is flyctl's default, so plain `fly deploy` is equivalent. Spelled
# out here only to match what deploy-api.yml runs. Pass --local-only instead if
# you specifically want to build with your own Docker daemon.
fly deploy --remote-only
fly status
```

Then, against the Fly origin directly — no Netlify involved yet:

```bash
# Expect 200 and the bare string `ok` - healthHandler writes no JSON and sets no
# content-type. This is also what Fly's own health check hits.
#
# Use GET, not `curl -I`. The no-auth carve-out in app.go is `r.Method ==
# http.MethodGet`, so a HEAD falls through to the JWT middleware and comes back
# 401 on a perfectly healthy deploy. (fly.toml's check pins `method = "GET"` for
# the same reason.)
curl -i https://big-shop-api.fly.dev/api/bigshop/health

# Expect 401. A 200 here means auth is not running - stop and check the [env] block.
curl -i https://big-shop-api.fly.dev/api/bigshop/recipes

# Expect 200 and your real recipes. Grab a token from the browser: log into
# www.bigshop.life, open devtools > Network, copy the Authorization header off
# any /.netlify/functions/recipes request.
curl -i -H "Authorization: Bearer <token>" https://big-shop-api.fly.dev/api/bigshop/recipes
```

If the machine is up but every request hangs, it is almost certainly the DB: `fly logs`
shows the `init()` panic or ping failure. Both APIs talk to the *same* production TiDB, so
there is no data migration and no divergence — but it does mean a mistake here is visible
to real users' data. Read before you write.

## 4. Wire up the deploy pipeline

```bash
fly tokens create deploy
```

Add the output as a repository secret named `FLY_API_TOKEN`
(Settings → Secrets and variables → Actions). `.github/workflows/deploy-api.yml` fails at
its last step without it.

A deploy token is scoped to this one app — do not use a personal access token.

Test it: Actions → Deploy API → Run workflow. It always deploys `master`, whatever branch
you dispatch from.

**Run workflow is also how you force a redeploy — re-running an old CI run is not.**
Deploy API only proceeds when the commit that triggered it is still `master`'s tip, so
re-running CI for an older commit now skips with a notice explaining why, instead of
deploying. That is deliberate: the workflow definition always comes from `master`'s tip
while the checkout is pinned to the triggering commit, so an older trigger runs today's
steps against a tree that predates them (it once called a script that did not exist yet,
and failed at exit 127), and it can also put an older commit on top of a newer one that
has already shipped. See the comment on the `guard` job in `deploy-api.yml`.

## 5. Cut over

This is the only step users can notice.

**Do not merge the migration PR until steps 1–4 are done and step 3's checks passed.**
`.env.production` in that PR already carries the post-cutover values —
`NEXT_PUBLIC_API_HOST=/api/bigshop` and
`API_HOST_INTERNAL=https://big-shop-api.fly.dev/api/bigshop` — so **merging is the
cutover** for the frontend, not a preparation for it. There is no separate flip to make
afterwards. That is deliberate: the alternative was leaving a stale Lambda URL committed as
a silent fallback, where forgetting the Netlify variable would quietly keep half the app
pointed at a Lambda that Phase 5 later deletes.

What this means in practice: the Fly machine must be serving correctly *before* you merge,
which step 3 already establishes against real production data.

Netlify's own environment variables override `.env.production` (`@next/env` never replaces
a key already in `process.env`), which is what makes the UI the rollback lever below.

Once merged, confirm the Netlify deploy went green, then verify the proxy:

```bash
# Same three checks as step 3, but through www.bigshop.life. Same results expected.
curl -i https://www.bigshop.life/api/bigshop/health
curl -i https://www.bigshop.life/api/bigshop/recipes
curl -i -H "Authorization: Bearer <token>" https://www.bigshop.life/api/bigshop/recipes
```

Then the checks that specifically test the proxy rather than the origin:

- **Is it a rewrite, not a redirect?**
  `curl -si https://www.bigshop.life/api/bigshop/health | head -1` must be `200`, with no
  `Location` header and no change of URL. A `301`/`302` means `force = true` did not take.
  Note `-i` and not `-I`: see the GET-only carve-out above.
- **Does the response come back as JSON?** Netlify rewrites `Accept` to `*/*,image/webp` on
  the way through, and Huma content-negotiates on `Accept`. `*/*` resolves to JSON and this
  was verified against the container directly, but verify it through the real proxy too —
  a header the framework reads, mutated by an intermediary, is exactly the shape of bug
  `follow-ups.md` #12 records being caught only by e2e.
- **Do writes work?** A `PUT`/`PATCH`/`DELETE` through the proxy, not just a `GET`.
- **Is it actually faster?** Time a shopping-list generate for an account with a few
  recipes on it, against the Lambda doing the same. This is the whole point of the
  migration — ADR-0006 predicts 300–500ms. If it is not faster, stop and find out why
  before continuing.

### Check Netlify isn't still overriding these

If either name is **already set** in Netlify (Site configuration → Environment variables),
its value wins over `.env.production` and the cutover will not happen. Check both:

| Variable | Wanted value | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_HOST` | `/api/bigshop` | Relative. Same-origin via the rewrite above. Very likely set today to the Lambda URL — **update or delete it** |
| `API_HOST_INTERNAL` | `https://big-shop-api.fly.dev/api/bigshop` | Absolute, straight to Fly. Must never gain a `NEXT_PUBLIC_` prefix |

Deleting both is fine and is the simplest outcome — `.env.production` then supplies them.
Setting them explicitly is also fine, and is what you will do to roll back.

What must not happen is setting only `NEXT_PUBLIC_API_HOST` to the relative path while
leaving `API_HOST_INTERNAL` unset in *both* places. Three things call the API from inside a
Netlify function — `lib/authenticate.ts`, `lib/dave/tools.ts` and
`lib/recipe-import/known-names.ts` — and a relative URL has no origin to be relative to in
Node. `serverApiHost()` detects that case explicitly and logs which variable is missing
rather than letting a `fetch` throw for no stated reason, but the routes still fail.

`lib/authenticate.ts` is the one to watch: it is on the critical path of every
authenticated Next.js API route. If it breaks, `/api/recipe-image` and the parse routes all
start 500ing.

### Then check it in a browser

Load `/recipes`, open a recipe, edit and save it, add it to the Shopping List, mark
something bought. Watch the Network tab — requests should go to
`www.bigshop.life/api/bigshop/*`, not to `.netlify`. Then try a Photo or URL import, which
is what exercises the server-side consumers, and ask Dave something that makes him search
recipes.

### Rollback

In Netlify's environment variables, set **both** to the Lambda:

```
NEXT_PUBLIC_API_HOST = https://www.bigshop.life/.netlify/functions/recipes
API_HOST_INTERNAL    = https://www.bigshop.life/.netlify/functions/recipes
```

Then redeploy. Netlify's values override `.env.production`, so this needs no code change
and no revert. Set both, not just the first — leaving `API_HOST_INTERNAL` pointed at Fly
would roll back the browser and not the three server-side callers.

This works because the Lambda is still deployed and still registers its routes under
`/.netlify/functions/recipes`. `main.go`'s `lambdaBasePath` exists precisely so that stays
true while the server runs on `/api/bigshop`. No Fly changes, no database changes — both
APIs are talking to the same TiDB throughout.

## 6. Repo settings

**Add `go` to the `required checks` ruleset** (Settings → Rules → `required checks`). It
currently lists `build-lint-test` and `e2e` only, and the ruleset matches on job name, so
the new job gates nothing until you do.

This matters more than a missing gate. `deploy-api.yml` keys off the whole CI workflow's
conclusion, so a red `go` job merged through the un-updated ruleset silently stops the API
deploying while Netlify goes on shipping the site from the same commit — a frontend and an
API drifting apart, with no red required check anywhere to say so.

## 7. After the cooling-off period — **done**

Phase 5 has shipped. It deleted the `lambda.Start` branch and `lambdaBasePath` from
`main.go`, dropped `aws-lambda-go` and `aws-lambda-go-api-proxy` from `go.mod`, removed
`GO_VERSION` from `netlify.toml`, renamed `netlify-functions/recipes/` to `api/`, and
replaced the CORS config's `AllowedOrigins: {"*"}` / `AllowCredentials: true` pairing —
which the CORS spec forbids, so it never did what it looked like it did — with a named
origin allowlist.

**So the rollback described in step 5 no longer exists.** There is no Lambda to revert to:
Netlify stopped compiling one the moment the entry point was deleted, and the function
that was still deployed serves whatever it last built until someone deletes it. Steps 1–6
above are kept as the record of how the cutover was carried out, and the warnings in them
about preserving the rollback should be read in the past tense.

Undoing the migration now means redeploying the API somewhere, not flipping an environment
variable. The measured reason not to is in ADR-0006: ~165ms of server latency on Fly
against ~1624ms on the Lambda.
