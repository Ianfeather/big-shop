# Safer, more reliable recipe imports

Code at commit `a69b160`.

## On PR 260's preview, with the real model

| Tried | What happened |
| --- | --- |
| All four import routes with no login | 401 from each. Before, the live site's `/api/parse-recipe-text` answered 200 |
| Four invented recipe pages, drawn to look like photos | See below |
| Two links, each for the recipe and for the method, and a 22-line ingredient list | Read, in 3 to 13 seconds |

Three of the pages have amounts blurred out, and one is fully legible.

| Page | Live site, before | Preview, after |
| --- | --- | --- |
| Stew, two amounts blurred | 3 runs: 2 of them guessed at least one amount without asking | 4 runs: asked about both amounts every time |
| Daal, one amount blurred | 3 runs: asked every time | 3 runs: asked every time |
| Cake, one amount blurred | 3 runs: asked every time | 3 runs: asked every time |
| Soup, all legible | 3 runs: asked about nothing | 2 runs: asked about nothing |

Photos took 6 to 17 seconds on the preview, including the wait between checks, and 2 to
11 on the live site.

## On the local stack, with the model's answers stubbed

| Tried | What happened |
| --- | --- |
| A photo whose answer is ready on the third check | The draft appeared, asking about both unclear amounts, one of them with a single reading: [desktop](./smudged-amounts-desktop.png), [phone](./smudged-amounts-phone.png) |
| Double-clicked Parse ingredients | One request, and one row added. The button is disabled meanwhile: [phone](./parsing-phone.png) |

## Tests that fail without the change

- Pressing Parse ingredients twice, and calling either parse route without a login (Vitest).
- The camera link and an emailed invite, when a Next.js startup file fails to load (e2e, on a production build).

## Not verified

- A photo that really takes longer than 30 seconds. None did, so the limit itself was not crossed.
- Photos of a real cookbook.
