# Dave plans a week and changes the Shopping List

The commit is the one named in [checks.md](./checks.md).

The app ran locally with its real database, API, chat route and tools. Only OpenAI
was replaced, by a small local server that picks tool calls from keywords.

| Tried | Result |
| --- | --- |
| Asked for four dinners, two veggie, six people on Saturday | A plan card, and nothing on the list yet ([desktop](./plan-desktop.png)) |
| Swapped Wednesday | Stroganoff became Masala Prawns at once, without asking the model ([phone](./plan-phone.png)) |
| Add to list | All four Recipes on the list, the hotpot for 6 and the others for 2 |
| "We've got onions, add milk, and drop the pork" | Onion ticked, Milk added, the pork gone, and the page behind Dave showed it ([phone](./change-phone.png), [desktop](./change-desktop.png)) |
| Undo, then Undo again | The list exactly as it was before that message, and then before the plan |

The model was also sent the plan as swapped, with "added to the list", on the next message.

## The history test fails without the fix

With every Recipe on the list logged each time, as before,
`TestOnlyARecipeNewToTheListIsAUse` fails: 2 and 3 events where it wants 1 and 2.

## Not verified

- **What the real model does with these tools**: how good its plans are, and whether
  it picks the right tool. Cloud sessions have no `OPENAI_API_KEY`, so the evals,
  three of them new or rewritten, have not been run.
- Similar Recipes in Dave's search against the real service, which also needs a key.
  The unit tests cover merging them and carrying on without them.
