# The API refuses to start in production with the login check off

`DISABLE_AUTH=true` signs every caller in as one local user. The Go binary was
run against the local seeded database with these settings:

| Settings | Result |
| --- | --- |
| `DISABLE_AUTH=true`, `DEPLOY_ENV=production` | exits 1 |
| `DISABLE_AUTH=true`, `FLY_APP_NAME=big-shop-api` | exits 1 |
| `DEPLOY_ENV=production`, login check on | starts; `/health` 200, recipes without a token 401 |
| `DISABLE_AUTH=true`, local settings | starts; recipes 200 |

Both refusals print:

```
failed to get application router: DISABLE_AUTH=true in production would sign every caller in as one user without a token; unset it
```

`TestAuthCannotBeDisabledInProduction` was run without the guard, and its two
production cases failed. With the guard, all four cases pass.

## One e2e failure on the way

The first full run had one failure out of 72:
`onboarding-welcome.spec.ts`, "?source=camera lands straight on Photo Import".
The page stayed on the Recipe Link tab. The run recorded in `checks.md` is a
second full run of the same commit, and it passed.

- Repeating that spec file 20 times gave 40 passes out of 40.
- Four cold starts of the dev server did not reproduce it.
- Blocking one request for Next.js's page list or build manifest gives the same
  symptom, because the page waits for `router.isReady` before reading the address.

That is a likely cause, not a proven one: the failed run kept no network record.
This change does not touch that page. It is filed on the board as
[a separate item](https://app.notion.com/p/440c724ecda181d9b11be11972f541f4).

## Not verified

- The refusal has not been tried on Fly itself, only with Fly's variables set
  locally.
