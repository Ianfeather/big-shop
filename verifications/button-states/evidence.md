# Button states

Commit: `cd0fc87`. Seeded data, Chromium. Compared with master in `next dev` and in a production build (`next build` + `next start`).

## Intended changes

| | Before | After |
| --- | --- | --- |
| Fetch while it is fetching: disabled, spinner in an outline button | ![](./disabled-spinner-before.png) | ![](./disabled-spinner-after.png) |
| The same button under the pointer | ![](./disabled-hover-before.png) | ![](./disabled-hover-after.png) |
| Keyboard focus on a phone tab (320px) | ![](./focus-tab-before.png) | ![](./focus-tab-after.png) |

The new states on `/dev/design-system`:

![](./design-system-after.png)

## What was checked

- **13 pages at 320, 600 and 1280px.** The production build was identical on 37 of 39. In dev, 31 of 39 were identical.
  - `/dev/design-system` differs at all three widths because of the new examples.
  - `/account` at 1280px differs by 10 pixels, each by 1 level in 255, on the bottom corners of "Delete your account". It repeats. The button is disabled until the account loads, so it now starts faded. After a forced repaint the page is identical at all widths.
  - The rest (`/account`, `/dave` and `/recipes/1/edit` at 320px, `/recipes/1` at 1280px, `/error` at 600px in production) are 12 to 85 pixels. `/dave` and `/recipes/1` differ the same way when master is compared with itself. `/error` was identical on three reruns, and `/recipes/1/edit` on two. `/account` at 320px was identical on five of seven runs, and its differing pixels are in the header, which this does not touch.
- **The two replaced buttons**, with API responses mocked to reach them: the "Link that account" line, with and without items on the list, "Clear list", and its confirm step. All were identical at the three widths in dev and production. Their hover colours and underlines match master in production.
- **Focus rings**, by pressing Tab in production on `/list`, `/recipes` and `/account`: Button, tag pills, the filter toggle and the phone tab all show a 2px ring.
- **Spinner**, with the import requests held open: Fetch and "Parse ingredients". The purple demo on the design system page is still white.
- Vitest (517 tests), lint and typecheck passed.

## Not verified

- The e2e suite and `scripts/verify.sh` were not run here.
- Save, link confirm and the final account deletion button were not driven while disabled. They use the same Button.
- The photo import spinners were not driven.
- Only Chromium was used.
