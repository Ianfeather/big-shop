# One layout for the public pages

Checked at commit `07e12bc` against `master` (`9e84128`), with auth off and the seeded
database. The branch ran both as `next dev` and as a production build
(`next build`, `next start`). Master ran as `next dev`. Consent was already
declined, except in the Cookie settings check.

| Check | Result |
| --- | --- |
| Full-page screenshots of `/`, `/support`, `/privacy` and `/error` at 320, 600 and 1280 | 12 of 12 pixel-identical to master, in dev and in the production build |
| Homepage with the logged-out stamp (`data-auth="out"`), same widths | identical in both |
| Server-rendered body HTML, with class names removed | identical on all four pages, including link targets and order |
| Head tags | the same set on all four pages; on `/` and `/error` the page's own tags now come after the shared ones |
| Hover and focus styles of the header, footer and main links | same computed colours, outlines and decoration as master |
| Moving between the four pages without a reload | each looks as it does on a direct load, in dev and production |
| "Cookie settings" on each page | reopens the banner, and Decline closes it |
| Wordmark on the homepage | still goes to `#top` |
| `/error` | returns 200, no console error, no 4xx or 5xx subresource |
| `npm run test`, `lint`, `typecheck` | 517 tests pass, no lint or type errors |

The navigation check found a fault in an earlier version of this branch, in dev
only. `/privacy` and `/error` restated a shared declaration at the same
specificity, and the shared stylesheet could load later and win. They now set a
custom property instead, so load order does not matter.

## Not verified

- The e2e suite, including the new `/error` entry in `e2e/pages.spec.ts`, was not
  run here. The `/error` row above is the same check done by hand on a desktop size.
- Only Chromium was used, and no real Auth0 login.
