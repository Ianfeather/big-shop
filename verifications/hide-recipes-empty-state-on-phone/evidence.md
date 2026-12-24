# Hide the empty recipe illustration on a phone

Commit: `3b993ce3ac64d6845a373f25dcbe04caa888be0d`. Driven with `drive.cjs` on `npm run dev:cloud`, seeded data.

- **Before, iPhone 13.** "Nothing open yet" fills the first screen and no recipe is visible.
  ![Before](./before-phone.png)
- **After, iPhone 13.** The section is hidden, and "Add new recipe", search and both seeded recipes are on the first screen. Tapping Veggie Chilli opened it.
  ![After](./after-phone.png)
- **After, desktop (1280px).** The illustration is still beside the recipes.
  ![Desktop](./after-desktop.png)

The switch at 800px is covered by `e2e/recipes-page.spec.ts`.

Not verified: a real iPhone. The phone here is Chromium emulating one.
