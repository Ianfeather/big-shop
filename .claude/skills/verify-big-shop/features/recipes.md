# Recipes

A user keeps their Recipes here: adds, reads, edits, deletes and finds them.

## Sub-features

- `recipe-create`, `recipe-edit`, `recipe-delete`
- `recipe-search` matches names, then Similar Recipes when they are configured
- `recipe-tag-filter` narrows by one or more Tags

## How to get to it (user POV)

- "Your Recipes" in the navigation, `/recipes`; choose one in the sidebar.
- "Add new recipe", then "Enter Manually", `/recipes/new`.
- "Edit" on a Recipe, `/recipes/<id>/edit`, which also holds "Delete Recipe".

## Driving it with drive.cjs

Preconditions: the seeded recipes are present.

- **Create.** On `/recipes/new` click the button `Enter Manually`, fill the labels
  `Recipe Name` and `Method` (`exact: true`), click `Save Recipe`. The URL becomes
  `/recipes/<id>` and "Recipe saved" appears.
- **Edit.** Change a field, click `Update Recipe`. The Recipe shows the new value
  after a reload.
- **Delete.** Click `Delete Recipe`. It returns to `/recipes` and the name is gone
  from the sidebar.
- **Search.** Fill the placeholder `Search...`.
- **Filter.** Click the button `Filter`, then a Tag. Recipes without it leave the
  sidebar; a second Tag adds its Recipes. `All` clears.
- **Proof.** `await (await api.get('recipes')).json()` agrees with the sidebar.

## Gotchas

- The sidebar lists every Recipe as a labelled checkbox, so `getByLabel('Method')`
  can match a Recipe's name. Use `exact: true`.
- Saving two tagged Recipes at the same moment can fail with a 500, a deadlock in
  MySQL. Create fixtures one at a time.
- Similar Recipes need `TYPESAFE_API_KEY`. Without it only name matches appear.
