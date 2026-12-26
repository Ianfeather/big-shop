# Kitchen

A user keeps a list of the food they have at home, typed in or read from photos.

## Sub-features

- `kitchen-add` adds an item, with or without an amount
- `kitchen-edit` changes an item's amount or where it is kept
- `kitchen-remove` removes an item, and Undo puts it back
- `kitchen-photo` reads photos into items to check, then adds the ticked ones

## How to get to it (user POV)

- "Your Kitchen" in the navigation ("Kitchen" on a phone): `/kitchen`.

## Driving it with drive.cjs

Preconditions: the kitchen is empty; "Nothing here yet" is shown.

- **Add.** In the form `Add an item`, fill `Item`, `Amount`, `Unit` and `Kept in`,
  and click `Add`. The item appears under its place.
- **Edit.** `Edit rice`, change the amount or place, `Save`.
- **Remove.** `Remove rice`, then `Undo`.
- **Photo.** Replace the model's answer: `page.route('**/api/recipe-image', ...)`
  with `{ items: [{ name, quantity, unit, location, unsure }] }`. Set a file on
  `input[type=file]`. The region `Found in your photos` lists the items, and
  `Add N items` saves them.
- **Proof.** Reload, or `api.get('inventory')`.

## Gotchas

- There is one kitchen for the whole account. Empty it when finished.
- An item marked `unsure` starts unticked, so it is not in `Add N items`.
- Adding something already there replaces its amount.
- Real photo reading needs `OPENAI_API_KEY`, so in a cloud session it can only be
  tried on a deploy preview.
