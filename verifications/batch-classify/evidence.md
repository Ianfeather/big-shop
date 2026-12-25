# Driven in the web app

Commit `5502265`, on the seeded local MySQL database. The code is unchanged since: the
branch has only been rebased and given another test.

Imported a recipe with 12 new Ingredients from a link and saved it. The model's
answer was replaced with a fixed one, because there is no key here.

- The recipe opened with all 12 lines, and the API returned the same 12.
- In the database, every Ingredient had its Unit Size of 150. Eleven had the
  proposed Base Unit, gram. The one proposed with a Unit that does not exist was
  left without one, as intended.
- Only the Ingredient proposed as a pantry staple was marked as one.

![The imported recipe](./imported-recipe.png)

Not verified: a real model's answer, or production.
