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

## Not verified

- The real model and real searches: see the PR for what was tried on its preview.
