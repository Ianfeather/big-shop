# Delete UI code that nothing uses

Built at `ca903b7`, then rebased onto the other clean-ups; `checks.md` covers the rebased commit. Driven with Playwright (Chromium) on `next dev` beside master, both on the same API and seeded data.

- **Pixels.** 13 pages at 320, 600 and 1280px, compared with master. The 12 production pages match. `/recipes/1` at 1280px differed by 15 pixels in the first run and by none in three more runs.
- **`/dev/design-system`** differs as intended: the `--color-accent` and `--gray-400` swatches are gone. The page is dev-only.
- **Interactions**, pixel-identical to master with no console errors: the open account menu and a toggled tag checkbox on the edit form (320 and 1280px), and the "Pick recipes" tab on `/list` (320px).
- **Automated.** Vitest (511 tests), lint, typecheck and `next build` pass.
- **The new test fails when it should.** It was run with an unused class added, a missing class referenced, an unlisted `styles[value]` lookup, a renamed `composes` target, the old `Form.tsx`, and the old CSS modules. It failed each time and named the offender.

Not verified: whether anyone outside the repository fetches `/static/data/*.json`.
