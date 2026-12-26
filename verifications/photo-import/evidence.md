# Several cookbook photos at once

Commit `bee23ba`, on the local stack, at desktop and phone width. The model's answers
were stubbed, because there is no OpenAI key here; everything else is real.

| Tried | What happened |
| --- | --- |
| Three photos at once, answered out of order | Three drafts in photo order, each beside its own photo: [drafts-desktop.png](./drafts-desktop.png) |
| Joined page 2 to Black Daal, answered "7" for the chillies, then reloaded | One draft with both photos, steps numbered 1 to 4 and 7 chillies: [joined-phone.png](./joined-phone.png) |
| "Add this method to it" on Lamb Hotpot, saved earlier without a method | Read back from the API: the method is there and its ingredients are unchanged |
| Edit, then back without saving | The form was filled in, and the draft was still there |
| Save recipe | Read back from the API with 7 red chillies and all four steps: [saved-phone.png](./saved-phone.png) |

Before the change, on the live site: four uploads to `/api/recipe-image` all
answered 500, and so did asking for a job that did not exist.

## Not verified here

How well the real model reads a page, or how long it takes on Netlify.
