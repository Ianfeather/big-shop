# Account and consent

Who shares the account, what is collected, and how to leave.

## Sub-features

- `account-invite` invites someone by email
- `consent-answer` accepts or declines analytics, and changes it later
- `account-delete` explains what will happen, then deletes

## How to get to it (user POV)

- The account menu, then the account page: `/account`.
- The cookie banner on a first visit; `Cookie settings` on `/account` and in the
  public footer.

## Driving it with drive.cjs

Preconditions: none. drive.cjs has already declined analytics.

- **Consent.** Click `Cookie settings`, change the answer, reload. The banner does
  not come back.
- **Deletion.** Click `Delete your account`. It says whether the recipes stay or
  go, and `Yes, delete my account` appears. Stop there and cancel.
- **Proof.** A screenshot of the confirmation, compared with the number of people
  in `api.get('account')`.

## Gotchas

- Never confirm the deletion on a shared stack: there is one account and no way to
  put it back. The deletion itself is covered by Go tests in `internal/pkg/service`.
- Sending an Invite sends email only where SendGrid is configured. Locally it only
  creates the Invite.
