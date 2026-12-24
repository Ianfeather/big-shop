# Icons in one file: evidence

Code commit: 149e909, compared with master at 9e84128. Seeded local database.

## Checks

- Vitest: 515 tests passed. Lint and typecheck passed.
- Temporary typos `icon="trsh"` on a Button and `icon: 'laef'` in `tag-meta.ts` both
  failed typecheck, the first with "Did you mean 'trash'?". Both were reverted.
- Pixel comparison at 320, 600 and 1280 wide: all 36 screenshots of the 12 pages other
  than `/dev/design-system` were identical.

## Fill at rest and on hover

A Playwright script read the computed fill and stroke of every visible svg shape on both
servers, at rest and with the pointer over its button or link, and compared screenshots of
that button. It covered the recipe list (filter open, one tag selected), a recipe, a recipe
with no method, the saved toast, the edit form, a list with an item (Clear list), the
account page and the design system. The empty method and the list item were faked in the
browser, so no data was changed.

On the app's pages, every fill, stroke and screenshot matched in the last two runs. An
earlier run also showed a pixel difference on one Batch Cook tag, with equal fills. It did
not come back and its cause was not found.

## Design system page

The `edit` and `user` samples are gone, and `batch` is grey like its neighbours instead
of black. The remaining samples moved left, so their pixels differ but their fills match.

| Before | After |
| --- | --- |
| ![before](before.png) | ![after](after.png) |

## Not verified

- `scripts/verify.sh` and the e2e suite were not run here.
- The tag icons in sidebar items, which are off behind `NEXT_PUBLIC_SHOW_TAG_ICONS`.
- The invite buttons were not opened on the account page. The same tick, cross and Button
  styles were checked on the design system page.
