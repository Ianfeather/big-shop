# Evidence: dependency updates and security alerts

Commit checked: `f82f25b`, compared with `cf7d9d5`.

## What was checked

- **Alerts.** `npm audit` finds 0 vulnerabilities. Every open Dependabot alert's
  package is at or above its fixed version.
- **Clean install.** `npm ci` from the new lockfile succeeded.
- **Recipe import, old parser against new.** 12 pages (the two saved real pages and
  ten awkward ones) went through `htmlToInput` and `recipeName` with
  node-html-parser 5 and 9. One differed: version 9 leaves entities in JSON-LD
  undecoded. The new test in `url.test.ts` failed for that reason before the fix,
  and passes with it. With the fix, 12 of 12 match.
- **Deeply nested pages.** 2,000 nested elements took 34 ms, down from 996 ms.
- **Source map upload.** `faro-cli` 0.11 and 0.14 sent the same five uploads to a
  local stand-in for Grafana, and both deleted the maps afterwards.
- **Telemetry.** The API sent logs, metrics and traces to a local stand-in for the
  collector after two requests.
- **API image.** The Dockerfile's `go build` line, run in `golang:1.26-bookworm`
  (Go 1.26.12) with modules from the host.
- **Pages.** `/recipes`, `/list` (adding and removing a Recipe) and `/dev/api-docs`
  in the running app. The docs page still logs the TypeError in `known-issues.md`
  (34), and expanding an operation shows no details. Both are the same on master.

## What was not verified

- A full `docker build` of the API image, because containers here cannot download
  modules, and a Fly deploy.
- A real upload to Grafana, and a real model reading an imported page.
