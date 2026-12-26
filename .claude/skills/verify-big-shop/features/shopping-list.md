# Shopping list

A user ticks the Recipes they will cook and shops from one combined list.

## Sub-features

- `list-choose` adds and removes Recipes
- `list-combine` adds up the same Ingredient across Recipes
- `list-people` scales one Recipe by the number of people
- `list-extra` adds an item that is in no Recipe
- `list-regulars` saves items bought every time, and puts them on later lists
- `list-bought` ticks items off, and back on
- `list-clear` empties it

## How to get to it (user POV)

- "Shopping List" in the navigation, or the homepage's main button: `/list`.

## Driving it with drive.cjs

Preconditions: the list is empty; "Your shopping list is empty" is shown.

- **Choose.** Click the text `Spaghetti Bolognese`, then `Veggie Chilli`.
- **Combine.** `Chopped Tomatoes` is one line showing 3 tins (800 g and 400 g).
- **People.** Beside each ticked Recipe, `One more person` in the group
  `People for <name>`. Its share of every combined amount changes.
- **Extra.** Fill the placeholder `beer, snacks...`, click `Add`.
- **Regulars.** Tick `I buy this regularly`, then add an extra. It appears under
  `Your regulars`, and stays there when the list is cleared. Tap it to put it on
  the list or take it off, or `Put them all on the list`. `Edit your regulars`
  removes one.
- **Bought.** Click an item. It moves to the bought items.
- **Proof.** Reload. The Recipes, the extra and the bought item are as they were.

## Gotchas

- A regular on the list is two checkboxes with one name. Scope to the region
  `Your regulars` for the one in the sidebar.
- Clearing the list does not remove regulars. Remove them when finished.
- There is one list for the whole account. Clear it when finished, and never drive
  it while the e2e suite uses the same stack.
- Ingredients marked as pantry staples (Olive Oil and Salt here) are in a closed
  group, not missing.
- One line can hold several amounts when their units cannot be converted.
