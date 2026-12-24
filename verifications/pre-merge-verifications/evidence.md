# Tried by hand

Commit `cf998a1c78eb536a70b3a19e871e162ff3e24190`, in a cloud session, on the seeded local database.

This change adds no product code, so what was tried is the process itself: the
skill's own launch, drive and cleanup steps, on the
[shopping list](../../.claude/skills/verify-big-shop/features/shopping-list.md).

- **Two recipes combine into one list.** Ticked Spaghetti Bolognese and Veggie
  Chilli. Chopped Tomatoes is one line, 3 tins, from 800 g and 400 g.
- **An extra item is kept.** Added "Bin bags", reloaded the page, and the list was
  the same.
- **Cleanup.** The list was cleared, the app was stopped, and this folder was
  still here.

![The combined shopping list after a reload](./shopping-list.png)

On an earlier commit, two failures were caused on purpose, and both were reported:
`scripts/verify.sh` with a type error added, and `drive.cjs` on a recipe that does
not exist.

## Not verified

- `scripts/verify.sh` on a laptop. It was only run in a cloud session.
- Auth0 sign-in, real model answers, Netlify's own behaviour and email delivery,
  as the skill lists.
