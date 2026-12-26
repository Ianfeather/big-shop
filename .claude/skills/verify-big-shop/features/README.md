# Feature map

What a user can do in Big Shop, how to reach it, and what proves it works. Read
the file for the feature a change touches before driving it.

| Feature | Covers | Specs |
| --- | --- | --- |
| [Recipes](./recipes.md) | create, edit, delete, search, filter by tag | `recipe`, `recipe-search`, `tag-filter`, `featured-recipe`, `sample-seeded-accounts` |
| [Recipe import](./recipe-import.md) | from a link, a photo or pasted text | `recipe-import`, `onboarding-welcome` |
| [Shopping list](./shopping-list.md) | choosing recipes, combining amounts, extras, ticking off | `shopping-list` |
| [Kitchen](./kitchen.md) | what is at home, typed in or read from photos | `kitchen` |
| [Dave](./dave.md) | the meal-planning chat | `dave` |
| [Account and consent](./account.md) | sharing, cookies, deletion | `account-deletion`, `consent` |

`e2e/pages.spec.ts` opens the main pages at desktop and phone size and fails on any
error, refused request or sideways scroll.

Not mapped yet: accepting an Invite, linking accounts (`/link/confirm`), and
marking a Recipe as Featured.

Each file has the same four sections: `Sub-features`, `How to get to it (user
POV)`, `Driving it with drive.cjs` and `Gotchas`.
