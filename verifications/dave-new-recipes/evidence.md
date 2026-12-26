# Dave finds new recipes on the web

The commit is the one named in [checks.md](./checks.md).

## In the app

Run locally, with Dave's answer and the page import replaced by fixed ones,
because the model needs a key. The recipes and sites shown are invented.

| Tried | Result |
| --- | --- |
| Asked for new curries | Three suggestions, each with a link, its site, a reason and Import ([desktop](./suggestions-desktop.png), [phone](./suggestions-phone.png)) |
| Import on the second | The panel closed, and the new recipe form fetched that link and filled in ([desktop](./imported-desktop.png), [phone](./imported-phone.png)) |

`e2e/dave.spec.ts` also imports a second suggestion while the form is already open.

## With the real model

Sent to the chat route on PR 250's deploy preview, as the live test account.

| Asked | Result |
| --- | --- |
| "I'm bored of our curries. Find me some new ones" | Four curries from four sites, 24s, 2 searches |
| Then "None of those. Show me some others" | Two different curries, 22s, 2 searches |
| A new quick vegetarian dinner, with a nut allergy | One recipe, and told to check it and its labels, 28s, 3 searches |
| New vegetarian weeknight dinners | Four, 30s, 3 searches |
| A pudding they had not made | Four, 20s, 2 searches |
| "Find me a curry" | Four of their own, no web search |
| "Do we have a goulash recipe?" | Said no, and offered to look online |
| "Add the second one to my shopping list" | Named the right one and said to import it first |

The four curries first suggested were all sent to the preview's import route, and
all four came back with a name, ingredients and a method (14 to 24s each, run at
the same time).

## Not verified

- Tapping Import on a real suggestion while signed in: numbered previews do not
  allow signing in, so the two halves were checked separately.
- Whether every suggestion suits a real household. The test account's recipes are
  invented, and each case was tried once.
