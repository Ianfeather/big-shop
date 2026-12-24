# Share photo import and the source tabs

Commit: `e9ca29f`. Driven in Chromium with seeded data, on this branch and on `master` side by side. `/api/recipe-image` was stubbed with Playwright routes, as `e2e/recipe-import.spec.ts` does.

- **At rest.** `/recipes`, `/recipes/new` and `/recipes/1/edit` at 320, 600 and 1280 wide: 9 of 9 pixel-identical to `master`.
- **Photo import on `/recipes/new` and method import on `/recipes/1/edit`**, at 390 and 1280 wide: success, failed job with and without a reason, a 500 from the upload, and a text file. Also a method import over a method that is already there. 22 of 22 runs matched `master` on page text, form values, upload mode, number of polls and URL, with no page errors. On the phone run, switching tab during the import still filled the form.
- **Error panel** (intended change). Before is above, after is below. It is now announced through `role="alert"`; `master` had no alert there.
  ![Desktop](./error-desktop.png)
  ![Phone](./error-phone.png)
- **Photo buttons.** In pairs, before then after: Add New Recipe at rest and hovered, then Method Import at rest and hovered. The icon no longer vanishes on hover.
  ![Buttons](./photo-buttons.png)
- **Unit tests.** 524 pass, with lint and typecheck. The hook's tests were watched failing with stale callbacks, with polling that never stops, and with callbacks that fire on every render.

Not verified: the Playwright suite itself, a real camera, a real extraction, or a screen reader.
