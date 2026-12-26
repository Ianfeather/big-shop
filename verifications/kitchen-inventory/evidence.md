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

## The real model

Seven photos from Google's Open Images set (real fridges, shelves and a worktop, none
taken for this), sent to the route on PR 255's preview. Nothing was saved. Each took 7
to 19 seconds.

| Photo | Result |
| --- | --- |
| Fridge door of spirits and energy drinks | All counted correctly. It called one of two tequilas gin, and marked it unsure |
| Fridge with beer, water, cola and wine | All found, with the wine marked unsure |
| Worktop with coffee and fruit | All found. The toaster and other objects were ignored |
| Shelves packed with old tins | Read the labels, but named tins of peaches "peach" |
| Shelf of honey and jam | Both, with no amounts |
| Dark, blurred store room | Two bottles, one marked unsure |
| Shelves of empty, crushed tins | Nothing |

Commit `9ca8bc7` then changed the prompt so that tinned food is named as tinned, and
"can" is never used beside "tin". On four of the photos again, both were fixed: "tinned
peach", "tinned sweetcorn", and so on. Those took 11 to 26 seconds.

Results vary between runs, and counts are not exact: one run said five bananas where
about three show, and one took the energy drinks for lager, marked unsure.

The screenshots above are from before that prompt change, which does not affect them.

## Not verified

- A real phone's camera.
- Your Kitchen on the live site: a preview uses the live API, which has no inventory
  until this is merged.

The headings show in a fallback serif because `fraunces-600.woff2` is missing the
letters. "Your Recipes" and "Your account" already have the same problem.
