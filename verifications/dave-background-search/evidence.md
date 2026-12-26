# Dave's web search runs in the background

The commit is the one named in [checks.md](./checks.md).

## The failure

On the live site, one of three requests for new recipes answered 502. Netlify's log
for it shows 30.07 seconds. The other two took 22.0 and 29.3 seconds.

## With the real model

On PR 253's deploy preview, as the live test account, all at once:

| Asked | Total | Slowest single request | Result |
| --- | --- | --- | --- |
| New vegetarian weeknight dinners (the one that failed) | 28s | 6.3s | 1 recipe, 3 searches |
| New curries | 25s | 5.0s | 4 recipes, 4 searches |
| New fish dinners | 29s | 7.0s | 3 recipes, 2 searches |
| A quick vegetarian dinner, with a nut allergy | 33s | 7.2s | 4 recipes, 3 searches |
| "Find me a curry" | 7s | 7.2s | Four of their own, no web search |

The curries used 4 searches although `max_tool_calls` is 3, so that limit is not exact.

## In the app

Run locally with Dave's answer and the search result replaced by fixed ones. While
he searches, the panel says so ([desktop](./searching-desktop.png),
[phone](./searching-phone.png)), and the message goes when the recipes arrive.
