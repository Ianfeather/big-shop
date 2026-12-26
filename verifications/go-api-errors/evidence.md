# Go API errors and account lockouts: driven by hand

Commit `43d3af46a66cf791b6d30467a0ed37b9c51eea05`, on the seeded local stack.

| Tried | Before | Now |
| --- | --- | --- |
| Accept, on `/account`, an invite to the Account you are already in | 500, then locked out (from the new test) | Accepted. `GET /account` is unchanged and the recipes still load: [screenshot](./recipes-after-accepting.png) |
| `PUT /recipe` for a Recipe that does not exist | 500 (from the new test) | 404 |
| `POST /shopping-list` with a Recipe that does not exist | 500 (from the new test) | 404 |
| `POST /account/add` | 200, and a made-up member (from the new test) | 404 |
| `SIGTERM` while `GET /recipes` waits on a locked table | connection dropped, no response | 200, then exit 0 |
| `SIGINT` in the same place | not measured | 200, then exit 0 |

Each new test was also run against the code on `master`, and failed there for the
reason it describes. `graceful` is new, so its "before" is the `SIGTERM` row.

## Not verified

- Fly itself. That it sends SIGINT and waits five seconds is from its
  documentation. The API uses at most four.
- That telemetry buffered at exit reaches Grafana: the collector beside the API is
  stopped at the same time.
- A real slow SendGrid. The time limit is tested with a sender that never answers.
