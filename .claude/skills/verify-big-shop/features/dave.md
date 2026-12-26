# Dave

A chat that suggests meals from the user's Recipes and fills the Shopping List.

## Sub-features

- `dave-chat` sends a message and shows the answer
- `dave-failure` says so in the chat and lets the user try again
- `dave-list-refresh` shows what Dave added on an open `/list`, and the next tick keeps it
- `dave-plan` shows a Meal Plan as a card: Swap changes one meal, Add to list adds them all
- `dave-undo` reverses the last change to the Shopping List, made by Dave or by Add to list

## How to get to it (user POV)

- The speech bubble in the header ("Chat with Dave"), on any signed-in page. It opens a panel
  (`role="dialog"`), and closing it keeps the conversation until a reload.
- `/dave`, the old page, redirects to `/list` with the panel open.

## Driving it with drive.cjs

Preconditions: none for the panel; `OPENAI_API_KEY` for a real answer.

- **Answer for the model.** `page.route('**/api/dave/chat', r => r.fulfill({ json: { message: { content: '...' } } }))`.
- **A plan.** The same, with `plan` in the message (the shape is in `lib/dave/types.ts`). Add to
  list and Undo then use the real API.
- **Send.** Fill the placeholder that begins `Ask Dave about`, click `Send`. The
  message and the answer both appear, and the box empties.
- **Proof.** A screenshot of the exchange, and the request's `messages`.

## Gotchas

- Without a key the real route fails, and the chat shows "having trouble
  connecting". That is the expected failure, not a broken page.
- Answering for the model skips Dave's tools. A change in `lib/dave/` needs
  `lib/dave/tools.test.ts` and the evals. To see the real model use a change from
  a cloud session, use the [live test account](../../../../docs/live-test-account.md)
  on the PR's deploy preview.
