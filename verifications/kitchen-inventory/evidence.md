# Your Kitchen: what an Account has at home

Commit `cc4c08b`, on the local stack, at desktop and phone width. The model's answer
to the photo was stubbed, because there is no OpenAI key here, and the "photo" is a
drawing. Everything else is real.

| Tried | What happened |
| --- | --- |
| Opened an empty kitchen, then added rice, chopped tomatoes, garden peas (no amount) and butter | Each appeared under the place it is kept |
| Chose a photo | Seven items to check. Butter says what it replaces, pesto (marked unsure) starts unticked, and cheddar opens to edit: [desktop](./check-photo-desktop.png), [phone](./check-photo-phone.png) |
| Ticked pesto, added all seven, removed garden peas | "Added 7 items.", and an Undo for the peas: [desktop](./kitchen-desktop.png), [phone](./kitchen-phone.png) |
| Reloaded, then read it back from the API | Nine items. Butter is 250 gram, not 750, and the peas are gone |

`e2e/kitchen.spec.ts` covers the same ground on every run, plus editing an item.

## Not verified

- The real model on a photo of a real fridge or cupboard.
- A real phone's camera.

The headings show in a fallback serif because `fraunces-600.woff2` is missing the
letters. "Your Recipes" and "Your account" already have the same problem.
