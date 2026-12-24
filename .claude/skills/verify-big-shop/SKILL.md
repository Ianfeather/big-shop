---
name: verify-big-shop
description: The repeatable list of verifications for Big Shop, run before every merge. Runs every automated check, then drives the affected feature in the real web app and keeps evidence. Use before opening or merging a PR, or when asked to verify, prove or check a change.
---

# Verify Big Shop

Run this list, in order, on the commit that will be merged. A step that fails is
work still owed; fix it and run the step again.

| # | Verification | How | Applies to |
| --- | --- | --- | --- |
| 1 | Types, lint, unit tests, production build | `scripts/verify.sh` | every change |
| 2 | Go format, vet, tests with the race detector, and the tests that run SQL, on TiDB | same command | every change |
| 3 | Generated files match (`docs/openapi.yaml`, `types/api.d.ts`), migrations are append-only, scripts are executable | same command | every change |
| 4 | The Playwright suite in `e2e/`, on a new database | same command | every change |
| 5 | The changed feature, used the way a person would | "Drive" below | anything a user can see or that an API route does |
| 6 | The three required checks on the PR's head commit: `build-lint-test`, `go`, `e2e` | CLAUDE.md, "Shipping work" rule 3 | every change |
| 7 | After the merge: the deploys worked | "After the merge" below | every change |

Steps 1 to 4 are one command, which prints a line per check and takes about a
minute.

```bash
scripts/verify.sh <change>   # steps 1-4, saved to verifications/<change>/checks.md
scripts/verify.sh checks     # 1-3 only, while iterating; saves nothing
scripts/verify.sh web        # the half of 1-3 that needs Node, as CI's build-lint-test runs it
scripts/verify.sh go         # the half that needs Go, as CI's go job runs it
scripts/verify.sh e2e        # 4 only; saves nothing
```

Commit first: the results name the commit they are for, and migrations are
compared by commit.

## Results

Every verified change has a folder, `verifications/<change>/`, named for what it
does (`tag-filter`, `fix-list-reload`). [Its README](../../../verifications/README.md)
says what goes in it. Before opening the PR, and again before merging if the code
has changed since:

1. Run `scripts/verify.sh <change>`.
2. If step 5 applies, drive the feature with that folder as the evidence
   directory, and write `evidence.md` there.
3. Commit the folder by itself, after the commit it describes, and push.
4. Link the folder from the PR body, with the summary lines from `checks.md`.

A failed run is worth committing only if the PR is going to be opened anyway.
Then say in the PR what failed.

**A behaviour worth checking by hand twice belongs in `e2e/`.** Add a spec, not a
line to this table: step 4 and CI then both run it forever.

## Launch

For step 5. In a cloud session (`CLAUDE_CODE_REMOTE=true`):

```bash
npm run dev:cloud            # returns once the app is usable; run again after Go changes
```

On a laptop, `npm run dev:full` (it stays in the foreground, so background it).
Both serve <http://localhost:3000> with a migrated, seeded database, signed in as
`local-dev-user`, with the recipes "Spaghetti Bolognese" and "Veggie Chilli".

Only one stack fits in a cloud session, because the API's port is fixed.
`scripts/verify.sh` stops a running `dev:cloud`, so do step 5 after it. Its database
is separate, and yours is left as it was.

## Doctor

Read-only. Run it first whenever something looks off:

```bash
curl -s -w ' %{http_code}\n' localhost:3000/api/bigshop/health    # cloud; on a laptop use :8080
curl -s localhost:3000/api/bigshop/recipes                        # the seeded recipes
tail -n 20 /tmp/bigshop-dev/{api,web}.log                         # cloud only
```

## Drive

Pick the feature in [`features/`](./features/README.md), and write a journey: a
small module, kept outside the repo, that does what a user would.

```js
// /tmp/journey.cjs
module.exports = async ({ page, api, expect, shot }) => {
  await page.goto('/list');
  await page.getByText('Veggie Chilli').click();
  await expect(page.getByRole('checkbox', { name: /Celery/ })).toBeAttached();
  await shot('chilli-on-the-list');
};
```

```bash
.claude/skills/verify-big-shop/drive.cjs /tmp/journey.cjs verifications/<change>
PHONE=true .claude/skills/verify-big-shop/drive.cjs /tmp/journey.cjs /tmp/bigshop-evidence   # try things out here
```

It fails if the journey throws, if this app answers a request with a 4xx or 5xx,
or if the page logs an error. `api.get('recipes')` reads the API back. The rest of
its options are at the top of the file.

Prefer roles and labels to CSS selectors. Recipes in the sidebar are hidden
checkboxes: click their text, and assert on the checkbox with `toBeAttached()`.

## Evidence

- Drive the real path, and capture the action's result, not just a page that loaded.
- Check the side effect too: reload the page, or read it back with `api`.
- Replace only what is outside Big Shop, such as a model's answer, and say so.
- Look at the screenshots before relying on them, and keep only the ones that
  prove something.
- Write `verifications/<change>/evidence.md`: the commit, each thing tried and what
  happened, with its screenshot, and what was not verified.
- The repository is public. Capture only the seeded local data.
- To show a screenshot in the PR body, use a link as
  [EVIDENCE.md](../implement/EVIDENCE.md) describes.

## Cleanup

Remove what the journey created, then:

```bash
npm run dev:cloud -- stop    # keeps the database; on a laptop, stop dev:full with Ctrl-C
```

The results folder survives this. Check that it is committed.

## After the merge

Merging to `master` deploys the site through Netlify and the API through the
`Deploy API` workflow, separately, so one can fail without the other.

- `Deploy API` succeeded for the merge commit:
  `gh api 'repos/Ianfeather/big-shop/actions/runs?branch=master&per_page=10' --jq '.workflow_runs[] | "\(.name) \(.head_sha[:7]) \(.conclusion)"'`.
- Netlify's production deploy is `ready` on the same commit. GitHub does not show
  this; use the Netlify connector or [the dashboard](https://app.netlify.com/sites/big-shop/overview).

## What this does not cover

- Signing in with Auth0: every local stack runs with auth off. Use the
  [preview slot](../../../docs/deploy-previews.md).
- Real model answers (Dave, imports, Similar Recipes): they need keys that cloud
  sessions do not have. `npm run test:evals` covers Dave where there is one.
- Netlify's own behaviour: its timeout, caching and headers. Use a deploy preview.
- More than one node of TiDB. Steps 2 and 4 run on a single in-memory one, so not
  deadlocks under load. `dev:full`, `dev:cloud` and e2e on a laptop use MySQL.
- Email delivery: [email-testing-runbook.md](../../../docs/email-testing-runbook.md).

If a change touches one of these, say in the PR that it was not verified.

When the app and this skill disagree, run `/maintain-verification-skill`.
