# External services and credentials

- [bigshop Notion board](https://app.notion.com/p/87fae8a2ed054f2c874201e827639bd8):
  the ticketing system. See [notion-board.md](./notion-board.md).
- [Netlify](https://app.netlify.com/sites/big-shop/overview): the site.
- [Fly.io](https://fly.io/apps/big-shop-api): the Go API. Setup, cutover and
  rollback: [fly-migration-runbook.md](./fly-migration-runbook.md).
- [SendGrid](https://app.sendgrid.com): all outbound email. The onboarding programme
  is behind `ONBOARDING_EMAIL_ENABLED`, which is off. Testing it and switching it on:
  [email-testing-runbook.md](./email-testing-runbook.md).
- [Auth0](https://manage.auth0.com/dashboard/eu/dev-x-n37k6b/applications/HxkTOH3ZYxjbsgrVI4ii1CV2TQx7hk9G/settings):
  login.
- [TiDB Console](https://tidbcloud.com/console/clusters/10445360365857932862/sqleditor?orgId=1372813089209222715&projectId=1372813089454538934):
  the database.

## Database accounts

Each is kept as small as its job. The linked doc has the grant, why it is exactly
that, and how to rotate it.

| Account | Used by | Can do |
| --- | --- | --- |
| [API](./api-database-user.md) | the running API | four DML privileges on one schema, no DDL |
| [CI](./ci-database-user.md) | the deploy, to apply migrations | DDL as well |
| [Reporting](./reporting-database-user.md) | the three read-only scripts in `scripts/` | `SELECT` only |
| root | `backup-prod.sh` and `probe-charset-conversion.sh` only | everything |

The local stack runs the API under production's grant, so a change that needs a
fifth privilege fails on a pull request rather than as a 500.
