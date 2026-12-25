# Dave changes the list he can see

The commit is the one named in [checks.md](./checks.md).

Tried with the real model and the live test account, by sending the same messages
to the live site before the change and to this PR's deploy preview after it.

| Asked | Before | After |
| --- | --- | --- |
| "Actually make that six people", about a Recipe just added | Refused 2 of 9 times, calling no tool | Changed it 12 of 12 times |
| Swap one meal of a plan already on the list | Showed a new plan and left the list alone (1 of 1) | Swapped it on the list 4 of 4 times |
| "Clear those off my list, we've bought it all" | Ticked the Ingredients and kept the Recipes the first time asked; 1 later try did remove them | Removed the Recipes 4 of 4 times |
| Four dinners, no red meat, no fish | Included pork (1 of 1) | None of either in the last 4 plans, or in their alternatives |
| Three vegetarian dinners, nut allergy | Not tried | No nut Recipes, and a reminder to check the ingredients, 4 of 4 times |
| Swap a meal in a plan not yet added | A new plan | Still a new plan, 4 of 4 times (tried before the last two prompt edits) |

The first wording of the "no red meat" rule still let sausages and prawns through,
which is why the prompt now names them.

## Not verified

- A collection of 160 Recipes. The test account has 30.
- The evals, which need `OPENAI_API_KEY`.
- The panel on the preview, because a numbered preview can't be logged into. No
  component changed.
