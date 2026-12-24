# Dave answers again, and only for signed-in users

The commit is the one named in [checks.md](./checks.md).

The app ran locally with its real database and API. Only OpenAI was replaced, by
a small local server that asked for the same tools the model would and logged
what it was sent.

| Tried | Result |
| --- | --- |
| With Spaghetti Bolognese on the list, asked Dave to add the chilli | Dave searched, added it and said so. The list read back as both Recipes ([screenshot](./dave-adds-a-recipe.png)) |
| What reached OpenAI's stand-in | `gpt-5.6-terra`, `reasoning_effort: none`, `max_completion_tokens: 1000` |
| Posted to `/api/dave/chat` with no token | 401, and nothing reached the stand-in |

## The tests fail without the fixes

With `chat.ts` and `tools.ts` put back as they were on `master`, these failed for
the reason each one names, and they pass with the fixes:

- leaves the list alone when the existing one cannot be read (the replacing request was sent)
- never calls the model for a caller it cannot authenticate (it was called)
- does not let useMockApi skip the check in a production build (the model was called)
- calls a current model with the parameters it accepts (it was `gpt-3.5-turbo`)

## Not verified

- **A real answer from `gpt-5.6-terra`.** Cloud sessions have no `OPENAI_API_KEY`,
  so Dave's evals were not run. The model and parameters follow OpenAI's
  documentation.
- A real Auth0 token. Local stacks run with auth off, where any token passes but
  a missing one is still refused by the route.
