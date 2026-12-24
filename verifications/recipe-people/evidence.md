# Evidence: people per Recipe on the Shopping List

Commit `7ba0902`, driven with `drive.cjs` on the seeded local database
at desktop and phone size. Spaghetti Bolognese and Veggie Chilli both serve 2.

| Tried | Happened |
| --- | --- |
| Tick both Recipes | Each shows 2 people, and the amounts are as the Recipes write them ([before](./before-desktop.png)) |
| Bolognese up to 5 with three quick taps, Chilli down to 1 | Tomatoes are 800 g x 5/2 + 400 g x 1/2 = 2.2 kg, shown as 6 tins; mince is 500 g x 5/2 = 1.25 kg, shown as 1.3 ([desktop](./scaled-desktop.png), [phone](./scaled-phone.png)) |
| Reload, and read `GET /shopping-list` | Still 5 and 1, with the same amounts |
| Open the Bolognese's edit form | Serves is there, set to 2 ([form](./recipe-serves.png)) |

**Not verified:** what the model really answers for `serves`. Cloud sessions have no
`OPENAI_API_KEY`, so the import tests give a canned answer and check it reaches the save.

**Migrations 049 and 050** (estimated Serves, then Ian's corrections) were applied on TiDB to a
copy of the account's 161 Recipes from a production dump. Afterwards there were 157: 5 serving 1,
67 serving 2, 68 serving 4, 12 serving 6 and 5 serving 8. Comparing every ingredient line before
and after on MySQL, only Braised Short Rib's 13 lines, the pasta in Pea and Pancetta Pasta and the
two minces in Spaghetti and Meatballs changed. The four deleted Recipes took their tag, list and
history rows with them, and a second run changed nothing.
