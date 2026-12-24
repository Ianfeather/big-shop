# Dave as a panel

Driven with `drive.cjs` against `npm run dev:cloud`, at 1280x800 and as an
iPhone 13, on the code in the commit `checks.md` names. The model's answer was
stubbed, and the stub added Veggie Chilli to the list through the real API, as
Dave's own tool does.

| Tried | Happened |
| --- | --- |
| `/list`, "Chat with Dave" in the header | The panel opens over the list, and fills the screen on a phone |
| Send a message | The dots show, then the answer, with its numbered list on separate lines: [desktop](./answer-desktop.png), [phone](./answer-phone.png) |
| Look at the list behind it | It went from empty to the chilli's ingredients without a reload |
| Close the panel | [The list](./list-after-closing.png) has Veggie Chilli ticked |

[Before](./before-desktop.png), for comparison: the same exchange on `master`.

The e2e test "a recipe Dave adds appears on the open list, and the next tick keeps
it" was run with the re-read in `pages/list.tsx` taken out, and failed because
the ingredient never appeared.

Not verified: a real answer from the model (no key in a cloud session), the
`/dave` redirect on Netlify (only on `next dev`), and Safari.
