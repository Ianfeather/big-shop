# Recipe import

A user adds a Recipe without typing it out: from a link, a photo or pasted text.

## Sub-features

- `import-link`, `import-photo`, `import-paste`
- `import-method` fills in only the Method of an existing form

## How to get to it (user POV)

- `/recipes/new`: `Recipe Link` (the default) or `Import from Photos`.
- `Enter Manually`, then the box for pasting ingredients. On a form that already
  has ingredients, `Add ingredients` opens the box.
- `/recipes/new?source=camera` from the welcome email.
- The pencil beside `Method` on the form.

## Driving it with drive.cjs

Preconditions: no model key is needed, because the route is answered for it.

- **Answer the extractor.** `page.route('**/api/parse-recipe-url', r => r.fulfill({ json }))`,
  with the shape of `parsedRecipe` in `e2e/recipe-import.spec.ts`. The other routes
  are `/api/parse-recipe-text`, `/api/recipe-image` and `/api/parse-method-url`.
  A photo takes two: `/api/recipe-image` answers `{ id }`, then
  `/api/recipe-image/result` answers `{ status: 'done', result: { recipes: [{ ...recipe,
  doubts: [] }] } }`. `e2e/photos.ts` does both.
- **Import.** Fill the label `Recipe URL`, click `Fetch`. The form holds the name
  and ingredients.
- **Photos** become drafts on the page, each with its own `Save recipe`, instead
  of filling the form. They survive a reload.
- **Proof.** Click `Save Recipe`, then read the Recipe back with `api`.

## Gotchas

- Filling the URL does nothing by itself; it is read on blur, Enter or `Fetch`.
- Link, photo and pasted text each reach the save a different way. A change to one
  needs the others checked as well.
- This proves everything after the extraction. Whether the model reads a real page
  properly is not covered.
