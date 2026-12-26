# Modern forms

Driven at `bd9d57b` against the local stack, at desktop and phone size. In each pair,
master before this work is on the left and this branch on the right.

| Tried | What happened | Picture |
| --- | --- | --- |
| Edit a recipe | Nothing overflows into the sidebar, units are readable, saved ingredients come first, and the fields share rows | ![](./edit-before-after.png) ![](./edit-phone-before-after.png) |
| Kitchen, with a row being edited | Same fields and buttons as every other form | ![](./kitchen-before-after.png) ![](./kitchen-phone-before-after.png) |
| Account | The invite field has a visible label | ![](./account-before-after.png) |
| Check a recipe read from a photo | The recipe sits in one panel beside its photo, with a heading for each part | ![](./photo-check-before-after.png) |
| Shopping list side fields and regulars | Boxed fields, and chosen regulars look like chosen tags | ![](./list-before-after.png) |
| Create a recipe by hand, setting servings with the stepper and ticking a tag with the space bar | Saved; the API returned the tag and serves 4 | |
| Add an ingredient to it, then open it again | Saved and listed; the paste box was behind "Add ingredients", which opened it with the cursor inside | ![](./add-ingredients-phone.png) |
| Import a method from a link, first mistyped | The field is marked invalid, then the new method is offered; replacing and saving it reached the API | ![](./method-offer-phone.png) |
| Delete that recipe | Gone from the API's list | |
| Add an item to the kitchen from a photo, remove it | Added, then removed with Undo offered | ![](./kitchen-photo-desktop.png) |
| Open the account deletion step, then cancel | The warning and both buttons show; nothing deleted | ![](./account-delete-desktop.png) |
| Add an item as a regular, then remove the regular | Ticked in both places, then gone from the API's list | |

Also checked by script: no sideways scroll and no clipped select at 320, 360, 390,
640, 820 and 1000 pixels wide on the new recipe, edit recipe, recipe, kitchen,
account and list pages; and a visible focus style on every control reached with Tab
on those pages. An incoming invite was looked at with a stubbed answer.

Stubbed: the model's reading of the photos and of the method link, and the incoming
invites, and the reading of the pasted ingredient. Not checked: a real photo or link being read, a real phone, Safari or
Firefox, a screen reader.
