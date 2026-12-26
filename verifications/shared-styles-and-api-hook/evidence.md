# Evidence: shared styles and one hook for signed-in API calls

Commit `70abfdd`, on `npm run dev:cloud` with the seeded data. Nothing should look or
behave differently, except at exactly 640px wide.

## Styles: the pages before and after

A script opened 12 pages at 390, 639, 640, 641 and 1280px, before the styles commit and
after it, and compared every computed style of every element, and a screenshot of each.
The pages: home, privacy, support, error, list, recipes, a recipe, its edit form, new
recipe, account, kitchen and the design system. At 390 and 1280px it also compared up to
60 controls hovered and 70 presses of Tab.

- Styles: identical everywhere, apart from the time on Dave's greeting, and the empty
  state on `/recipes` at 640px, which is the intended change.
- Screenshots: 59 of 60 byte for byte. The other, `/list` at 1280px, differs by one
  level of 255 on a strip 2px wide.
- 640px: the header used its wide layout there while the empty state used its phone one.
  Now both use the wide one.

![The section heading in its places on the list](./shopping-list.png)
![Both fills of the pill button](./home-pills-and-banner.png)
![An empty list at exactly 640px](./empty-list-at-640px.png)

## The hook: every call signed in

Two journeys on the real API: opened the list, created, renamed and deleted a recipe,
opened the account page, and cleared the list. The recipe was read back from the API
after each step. The first journey checked every request to the Go API for a bearer
token, and all had one. `hooks/use-api.test.ts` covers a new token for each call, a
token error thrown unchanged, and the abort signal.

## Not verified

- Signing in with Auth0. Auth is off here, so a real expired session was not tried.
- Real imports, which need an OpenAI key. The e2e suite covers them with stubs.
