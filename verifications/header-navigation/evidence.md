# Your Kitchen in the account menu, Dave as an icon

Driven with `drive.cjs` against `npm run dev:cloud`, at 1280x800 and as an
iPhone 13, on the code in `4445152` (a comment in `components/svg` was reworded
afterwards, before the commit).

| Tried | Happened |
| --- | --- |
| Open `/list` | The navigation holds Shopping List and Your Recipes, with Dave's speech bubble beside the account button: [phone](./header-phone.png). Before: [desktop](./before-desktop.png), [phone](./before-phone.png) |
| Open the account menu | Your Kitchen, Account, Sign out: [desktop](./menu-desktop.png), [phone](./menu-phone.png) |
| Click Your Kitchen | `/kitchen` opens. Clicking it again from there closes the menu |
| Click the speech bubble | Dave's panel opens, as before: [phone](./dave-phone.png) |
| Measure the header from 640px to 700px wide | 65px tall throughout, so the account button no longer wraps. It was 118px from 640px to 680px |
| Measure the page at 320px and 375px | No sideways scrolling |

Not verified: Safari, and signing in with Auth0.
