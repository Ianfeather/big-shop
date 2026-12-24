# Dave answers in plain text, and is told to pick a complete dish

The commit is the one named in [checks.md](./checks.md).

The app ran locally with its real database and API. Only OpenAI was replaced, by
a small local server that answers with Markdown on purpose.

| Tried | Result |
| --- | --- |
| Asked Dave to add the chilli, with the stand-in answering `**Veggie Chilli** is on your list.` | The chat shows the name with no asterisks ([screenshot](./no-asterisks.png)), and the list held both Recipes |

With `chat.ts` put back as it was on `master`, "removes Markdown the chat would
show as literal characters" fails, because the asterisks come through. It passes
with the change.

## Not verified

- **Whether the real model now picks a complete dish.** That half is an
  instruction to the model, and cloud sessions have no `OPENAI_API_KEY`. The new
  eval, `evals/test-cases/complete-dish.json`, covers it but has not been run.
