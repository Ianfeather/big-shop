# The live test account

An ordinary Big Shop user on the live site, for what the local stack cannot show:
chiefly Dave with the real model, because `OPENAI_API_KEY` exists only on Netlify.
The password is saved in the cloud environment as `BIGSHOP_TEST_PASSWORD` and the
address as `BIGSHOP_TEST_EMAIL`. Never print either, or put them in a commit,
screenshot or PR: this repository is public.

It holds the sample Recipes and about 27 invented ones, and nothing of anyone's.

## Rules

- **This is production.** Its rows are in the live database, and every message to
  Dave spends real OpenAI credit. Run a handful of each case, not hundreds.
- **Only change this account's Recipes and Shopping List.** Don't send invites,
  link it to another account or delete it.
- **Only use Ingredients that already exist** when adding a Recipe (`GET
  /ingredients`). The Ingredient catalog is shared by every Account.
- It does not replace the local stack or the e2e suite.

## Using it

1. Sign in with Playwright at <https://www.bigshop.life>: click Log in, then fill
   `input[name=username]` and `input[name=password]` on `auth.bigshop.life`.
2. The access token is in `localStorage`, under the key containing `auth0spajs`
   whose value has `body.access_token`.
3. To try an unmerged change to Dave, send that token to
   `https://deploy-preview-<N>--big-shop.netlify.app/api/dave/chat`. A preview runs
   the branch's Next.js code with the real model, against production's API. You
   can't log in on a numbered preview ([deploy-previews.md](./deploy-previews.md)),
   but its API routes accept the token.

The environment's network settings have to allow each host, including the preview.
