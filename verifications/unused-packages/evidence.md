# Evidence: unused npm packages

Commit checked: `e4c1751`, compared with `9e84128`.

## What was checked

- **Usage.** Every direct dependency was searched for in all tracked files, and
  in the peer requirements of every package in the lockfile. The three removed
  packages have no import, config entry or script. No remaining package needs
  them.
- **Lockfile.** A script compared every entry before and after: 74 removed, none
  added, 62 changed only by gaining `"dev": true`, and no change to any version,
  URL or integrity hash.
- **Clean install.** `npm ci` from an empty `node_modules` succeeded and left the
  lockfile unchanged.
- **Checks.** `typecheck`, `lint`, `test` (59 files, 515 tests) and `build` passed.
- **Evals.** `evals/mock-api-server.js` started, and `/health` and `/recipes`
  answered 200. `node-fetch`, which `evals/test-runner.mjs` imports, still loads.
- **Pages.** `/recipes`, `/list`, `/account` and `/dev/api-docs` at 320, 600 and
  1280 wide: 12 of 12 screenshots were pixel-identical to master.
  `/dev/api-docs` still logs the Swagger TypeError in `known-issues.md` (34).

## What was not verified

- The evals themselves, which need `OPENAI_API_KEY`.
- A Netlify deploy build, the e2e suite and the Go tests.
