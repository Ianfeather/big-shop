# Evidence: macros per person on a Recipe

Commit `1005747`, driven with `drive.cjs` on the seeded local database at desktop and
phone size.

| Tried | Happened |
| --- | --- |
| Import a Recipe serving 2, with a new Ingredient whose macros were proposed, then save | 734 calories each, which is (300 g sausages x 1.8 + 400 g tomatoes x 0.16 + 200 g spaghetti x 3.71 + 15 ml oil x 8.13) / 2. Celery has no figures and is named ([desktop](./imported-desktop.png), [phone](./imported-phone.png)) |
| Change Serves to 4, then reload | 367 calories each |
| Open the seeded Veggie Chilli | Its onion and celery are in "whole", which has no size, so both are named ([desktop](./chilli-desktop.png)) |

The model's answer to the import was canned. **Not verified:** what the real model
proposes for macros, because cloud sessions have no `OPENAI_API_KEY`; and the
totals for production's Recipes, because there is no copy of them here.

**Migration 052** was run on TiDB against every Ingredient name it lists, by
`TestTheMacrosMigration`: each got plausible figures, and a Unit Size that was
already recorded was kept.
