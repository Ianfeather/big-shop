# Macros are calculated from the Global Catalog, not bought from an API

Status: accepted

A Recipe shows calories, protein, carbohydrate and fat per person. We work them out from
our own data: each Ingredient has figures per 100 of its Base Unit (`ingredient_macros`),
Unit Sizes turn "2 onions" into grams, and Serves divides the total.

Almost all of that already existed for the Shopping List. The only thing missing was four
numbers per Ingredient.

## Considered options

- **A recipe-analysis API** (Edamam, Spoonacular). Each needs an account and a key, and paid
  plans beyond a small allowance. Their terms restrict keeping results: Spoonacular's is
  reported as an hour, and Edamam's allows it only on some plans. So most views of a Recipe
  would be a paid call, and the figures would disagree with the weights our own list uses.
  Terms were read from search results in December 2026, not from the providers' own pages,
  which a cloud session could not reach. Check them before reopening this.
- **Asking the model for a Recipe's total.** Different each time, and nothing to correct
  when it is wrong.

## Where the figures come from

Existing Ingredients: the USDA's Standard Reference tables, which are public domain, with
labelled estimates for products it does not cover (migration 052). New ones: Recipe Import
proposes figures with the rest of an Ingredient's metadata, at no extra call.

## Consequences

- **They are estimates.** Raw weights, typical products, all of the oil and marinade
  counted. The page says so. Don't use them for anything medical.
- **They are worked out on every read**, so correcting an Ingredient corrects every Recipe.
- **An Ingredient that arrives without figures keeps none**, because Recipe Import proposes
  only for names it has not seen. The Recipe page names it.
