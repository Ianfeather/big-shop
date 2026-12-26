# Evidence: regular items on the Shopping List

Commit `02d5961`, driven with `drive.cjs` on the seeded local database at desktop and
phone size.

| Tried | Happened |
| --- | --- |
| Tick "I buy this regularly" and add seven items | Each goes on the list and under Your regulars |
| Clear the list, then reload | The list is empty; all seven regulars are still there, unticked |
| Tick Veggie Chilli, then tap Cereal, Oat milk and Bin bags | Those three join the chilli's ingredients, in `GET /shopping-list` too ([desktop](./some-on-list-desktop.png), [phone](./some-on-list-phone.png), [the list on a phone](./list-phone.png)) |
| Put them all on the list | All seven are on it, once each |
| Edit, and remove all seven | The section goes, and `GET /regulars` is empty ([desktop](./editing-desktop.png), [phone](./editing-phone.png)) |

**Not verified:** the "didn't save" message was not provoked. Two people changing
the regulars at once was not tried.
