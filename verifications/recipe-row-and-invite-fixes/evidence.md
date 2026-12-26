# Evidence: recipe rows, invites and the selected checkbox

Commit `180557f`, driven with `drive.cjs` on the seeded local database at desktop and
phone size.

| Tried | Happened |
| --- | --- |
| Type 77 as a quantity, then "Cancel edits", with the refetch held back | The Recipe page does not show 77 |
| A recipe with two onion rows: delete the first, save | The other onion row stays, and the API returns flour 20 gram and onion 50 gram ([desktop](./one-onion-left-desktop.png), [phone](./one-onion-left-phone.png)) |
| Tick a recipe on the Shopping List, reload, untick it | Its checkbox is checked, still checked after the reload, then unchecked ([desktop](./selected-after-reload-desktop.png), [phone](./selected-after-reload-phone.png)) |
| Invite someone | "An invite is on its way", and the box empties ([desktop](./invite-sent-desktop.png), [phone](./invite-sent-phone.png)) |
| Invite someone when the API answers 500 | An error, no success message, and the address is kept ([desktop](./invite-failed-desktop.png), [phone](./invite-failed-phone.png)) |
| Accept an invite when the API answers 500 | An error, and the invite comes back ([desktop](./accept-failed-desktop.png), [phone](./accept-failed-phone.png)) |

**Stubbed:** the parsed second onion, which is a model's answer; both 500s; and the
invite from Jane.

**Not verified:** a real screen reader, a real invite being accepted, and email delivery.
Rejecting an invite, and accepting one successfully, are covered by
`pages/account.test.mts` only.
