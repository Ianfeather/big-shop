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

## The real model

One run of each, sent to the route directly. The pages were made up and drawn to look
like photos.

| Photo, on PR 251's preview with the real model | Result | Time |
| --- | --- | --- |
| Black Daal, skewed and shadowed, one amount smudged | Every line right, and it asked about the smudged one: 2 or 3 (it was 1, which "Something else" covers) | 11s |
| Its second page, with no title | The method only, with the name left empty | 4s |
| Two recipes on one page | Both, each with its own ingredients and "Serves 4" | 9s |
| Lamb Hotpot, method only | The name, serves and method, with no invented ingredients | 3s |
| An introduction page with no recipe | Nothing found | 2s |
| Lamb Hotpot through Method Import | The method | 2s |

## Not verified

Photos of a real cookbook, and choosing photos on a real phone.
