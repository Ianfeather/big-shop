# Build the welcome intro on EmptyState

Commit: 4f84896, compared with master at 9e84128.

## What was compared

Both versions ran as development servers against the same API. Playwright took
full-page screenshots of each at 320, 600, 640, 641 and 1280 pixels wide, and
compared every pixel and the accessibility tree of the whole page.

The seeded account has recipes of its own, so it never sees the welcome. The
recipe list and shopping list responses were stubbed in the browser: starter
recipes only, and an empty list. Nothing was written to the database.

| State | Pixels | Headings and accessible names |
| --- | --- | --- |
| Welcome on `/list` | identical at all 5 widths | identical |
| Empty Shopping List on `/list` | identical at all 5 widths | identical |
| Nothing open yet on `/recipes` | identical at all 5 widths | identical |
| Failed add on `/recipes/add/nope` | identical at all 5 widths | identical |

The welcome's illustration measured 174, 220, 220, 154 and 200 pixels wide, the
same before and after. The `/recipes` illustration is still hidden at 320 to 641
and shown at 1280, as #228 intended.

Vitest (515 tests), lint and typecheck passed.

## Not verified

- The welcome with a real new account, because the local account is not one.
- The welcome's two buttons were not pressed. Their code did not change.
- A production build, and the e2e suite.
