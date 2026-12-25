# CLAUDE.md

Big Shop is a recipe management and meal planning app: a Next.js 16 / React 19
frontend on Netlify with Auth0, a Go API on Fly.io, and a TiDB
(MySQL-compatible) database.

This file loads in full at the start of every session, so it holds only what
every session needs. Anything narrower goes in a doc below, with a line here
saying when to read it.

## Read when it applies

| Before you... | Read |
| --- | --- |
| name something in the product (Account, Recipe, Shopping List...) | [CONTEXT.md](./CONTEXT.md) |
| change the schema, an API route, a hook, caching or an environment variable | [technical-architecture.md](./technical-architecture.md) |
| add or change a migration, or meet a schema error | [docs/migrations.md](./docs/migrations.md) |
| write a test, debug the e2e suite, or edit `.github/workflows/` | [docs/testing.md](./docs/testing.md) |
| run the stack on a laptop, or debug `dev:full` or `dev:cloud` | [docs/local-development.md](./docs/local-development.md) |
| take, return or run Docker in a worktree (laptop only) | [docs/worktrees.md](./docs/worktrees.md) |
| create, tag or query a Notion row | [docs/notion-board.md](./docs/notion-board.md) |
| touch production, its credentials or a hosted service | [docs/external-services.md](./docs/external-services.md) |
| chase a surprising error | [known-issues.md](./known-issues.md): investigated, and deliberately not fixed |

## Cloud sessions

**If `CLAUDE_CODE_REMOTE` is `true` you are in a cloud VM**, not on Ian's Mac.
The VM and its clone are yours alone. Where this section disagrees with the rest
of the file, a doc or a skill, this section wins.

- **Skip `treehouse`.** Branch off `origin/master` and work in the clone. Commit
  and push as you go: an idle VM can be reclaimed, and unpushed work goes with it.
- If `node_modules` is missing or stale, run `./scripts/cloud-setup.sh`.
- **`gh pr ...` does not work**, because it uses GraphQL and the proxy only
  allows REST. Use the built-in GitHub tools, or:

  ```bash
  R=repos/Ianfeather/big-shop
  gh api $R/pulls -f title='...' -f head=<branch> -f base=master -F body=@body.md   # open
  gh api $R/commits/<sha>/check-runs \
    --jq '.check_runs[] | "\(.name) \(.status) \(.conclusion)"'                    # checks
  gh api $R/pulls/<n> --jq .mergeable_state                                        # conflicts
  gh api -X PUT $R/pulls/<n>/merge -f merge_method=squash                          # merge
  ```
- **Run the app** with `npm run dev:cloud` (again to pick up Go changes, `-- stop`
  to stop). It returns once <http://localhost:3000> answers; logs are in
  `/tmp/bigshop-dev/`.
- **`npm run test:e2e` and `scripts/build-local.sh` do not work here.** Use
  `scripts/verify.sh`, which uses the host's Go.
- **There are no production credentials or `OPENAI_API_KEY` here, by design.**
  Don't run `backup-prod.sh`, `sync-from-prod.sh` or `migrate-prod.sh`, and don't
  ask for the keys. If a task needs them, say so and stop. The one exception is a
  throwaway account on the live site, for checking Dave against the real model:
  read [docs/live-test-account.md](./docs/live-test-account.md) before using it.
- The Notion board needs the Notion connector on Ian's claude.ai account. If it
  is missing, say so rather than skipping the claim.

## Laptop sessions: take a worktree first

Several agents share this machine, so never edit the main checkout. If
`$TREEHOUSE_DIR` is set you already have a worktree. If not, before anything else:

```bash
treehouse get --lease --lease-holder "claude-<short-task-slug>"   # prints the path; cd there
```

Use `treehouse`, not `EnterWorktree`. When the work is handed over: stop its
Docker stacks, push, then `treehouse return "$TREEHOUSE_DIR"`. A returned worktree
is reset. **Don't run a bare `docker compose` command in a worktree**: every one
is named `big-shop`, so it can hit another agent's containers.
[docs/worktrees.md](./docs/worktrees.md) has the safe forms.

## How to run and test the app

```bash
npm run dev:full            # laptop: MySQL + Go API + Next.js, on :3000
npm run dev:cloud           # cloud: the same, in the background
npm run test                # Vitest; test:watch to watch
npm run lint                # and: npm run typecheck
cd api && go test ./...     # Go tests that need no database
scripts/test-db.sh          # those plus the ones that run SQL, on TiDB; takes go test arguments
scripts/verify.sh           # every check CI runs, e2e included, about a minute
npm run test:evals          # Dave's evals; needs OPENAI_API_KEY
```

There is no mocks mode: run against the real stack. Auth is off locally, and you
are `local-dev-user`.

Rules that are easy to break without noticing:

- **A test under `pages/` is named `*.test.mts`**, and a helper for an API route
  lives in `lib/`. Next.js treats every other file under `pages/` as a route.
- **Anything whose correctness lives in SQL gets a `*_db_test.go` test.**
- **A change to recipes or the Shopping List needs the e2e suite**, not only
  Vitest. The list is one resource shared by every spec, so a spec that touches it
  must not run beside `shopping-list.spec.ts`.
- **Never edit an applied migration, or add one numbered below it.** Merging runs
  migrations on production before the new API deploys, so dropping a column takes
  two releases.
- **A page title sent to Google comes from `lib/analytics/page-titles.ts`**, never
  `document.title`, and a new route needs an entry there. Nothing non-essential
  loads without consent (`lib/consent.ts`). Add an analytics event only when its
  question needs more than Grafana's 14-day retention; otherwise it is a metric.
  See [ADR-0008](./docs/adr/0008-what-telemetry-does-not-carry.md) §1 and
  `lib/analytics/events.ts`.

## Tracking work: the Notion board

The [bigshop Notion board](https://app.notion.com/p/87fae8a2ed054f2c874201e827639bd8)
is the single source of truth for what is queued, in flight and finished. A row
has an **Item** (title), a **State** (`backlog`, `spec written`, `in development`,
`done`) and optional **Tags** (`blocked`, `needs answers`, `future feature`). Query
and create rows in the data source
`collection://f5066c26-2463-4017-a02d-c82c02eb23f3`.

### Claim an item before you touch it

The board is all that stops two agents building the same thing, so claiming is
the first action of the work, before any code, migration or spec edit.

1. **Check it is free.** If it is `in development`, stop: say so, and pick
   something else or ask. If it is tagged `blocked` or `needs answers`, read the
   body: it is parked on something you can't decide alone. If you think the tag is
   stale, say why and clear it; don't ignore it.
2. **Claim it**, whether you are building it or writing its spec: State to
   `in development`, **and** prefix the title with `WIP ` (before any `#N`).
3. **Say where the work is**: the branch name in the body now, the PR link once
   there is one.
4. **Release it when you stop, finished or not.** Always strip the `WIP ` prefix.
   - Merged: State `done`, and say in the body what actually shipped, including
     what the original framing got wrong. Not before the merge.
   - Spec written, not built: State `spec written`, and link the spec.
   - Stopped: put the State back, and say how far it got and what is on the branch.

### Everything else

- **Noticed something worth doing? Create a `backlog` row**, not a line in a
  markdown file or PR description. Set State explicitly, because there is no
  default, and write up the problem, what you found and what you left alone.
- **A minor documentation correction you just fix**, as an extra commit on your
  current branch, and mention in the PR. That covers making prose match what is
  already true. Restructuring a doc, changing what a runbook tells someone to do
  or writing an ADR is ordinary work and gets a row.
- `follow-ups.md` and `follow-ups-resolved.md` are a frozen archive, kept because
  old code and docs cite them. Don't edit them; correct the Notion row.

## Shipping work: pull requests

These rules apply to all work here, however it was started.

**1. Finishing means opening a PR** against `master`, without being asked. A
direct push to `master` is rejected, even for one line. Before opening it, and
again before merging if the code changed, run the
[`verify-big-shop`](./.claude/skills/verify-big-shop/SKILL.md) skill: the one list
of what to check and where the results go.

**2. A user-visible change needs screenshots in the PR body**, showing the state
that proves it works. A change with no visible surface needs none.
[EVIDENCE.md](./.claude/skills/implement/EVIDENCE.md) says how to embed them,
because relative image links break.

**3. Watch the checks to a conclusion, and fix what fails.** `build-lint-test`,
`go` and `e2e` are required. On a laptop: `gh pr checks --watch`, then
`gh run view <run-id> --log-failed`. A red check is work still owed: fix the cause
rather than reporting it as a question, unless it needs a decision that is
genuinely the user's. **Investigate a flaky-looking e2e failure; never re-run until
green**, because every run starts from a new database. Then report the outcome,
including anything you fixed.

**4. On a merge conflict, rebase without being asked**: `git fetch origin master`,
`git rebase origin/master`, `git push --force-with-lease` (never a bare
`--force`). Ask only if a resolution is a real judgement about behaviour. Then go
back to rule 3, because the head commit is new. Being merely behind `master` is
not a reason to rebase.

**5. Merging is the user's call**, except under rule 6. When they say to merge, do
all four steps:

```bash
gh pr merge <n> --squash                        # 1. squash unless told otherwise
git checkout master && git pull origin master   # 2. resync
git branch -d <branch>                          # 3. and the remote one, if it lingers
                                                # 4. release the board claim: State done, strip WIP
```

`-d`, not `-D`: if it refuses, find out why before overriding it.

**6. Two kinds of change merge themselves: a proven bug fix, and a simple change
the user asked for.** These are the only exceptions to rule 5. Merge without
asking, do all four steps, then say what you merged and why it qualified.
**Doubt about any condition means ask.**

A **proven bug fix**:

- **It restores intended behaviour.** New behaviour, changed copy, a different
  default or a judgement about what is better is not a bug fix, however small.
- **It has a regression test that you watched fail without the fix**, for the
  stated reason, and pass with it. If proving that is impractical, ask.

A **simple change**, such as hiding a section on a phone, adjusting spacing,
size or colour, or replacing copy with words the user gave:

- **The user asked for this change, and the request settles the result.** An idea
  of your own, a board row nobody asked you to build, or a request with two
  noticeably different readings is not one. A detail they left open, such as the
  exact breakpoint, is fine: say what you chose.
- **It only changes how existing screens look or read.** Nothing in the API, SQL,
  auth, consent, analytics, caching, what is saved or how a feature behaves.
- **You drove it in the real app** at phone and desktop widths, and the
  screenshots in the PR show the result and that the rest of the page is intact.

Both kinds:

- **Every verification passed**: `scripts/verify.sh`, and every required check,
  green on the commit being merged. For a bug fix, that is not enough without its
  test.
- **The diff is the change, its test and its evidence, and nothing else.** Deleting
  code the change made dead is in scope; tidying, renames and doc corrections are
  not.
- **A revert is the whole remedy.** No migration that rewrites or deletes rows, no
  change to secrets, deploy config, CI workflows, the ruleset or this file's rules,
  and no dependency bump.

If the user asked to see it first, or already has the PR for review, that wins.
