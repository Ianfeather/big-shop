# Verification results

What was checked before each change was merged, and the evidence. One folder per
change, committed on its branch, so it is reviewed and merged with the code it
describes.

| File | Written by | Holds |
| --- | --- | --- |
| `<change>/checks.md` | `scripts/verify.sh` | the commit, the time, and each automated check's result |
| `<change>/evidence.md` | whoever drove the feature | what was tried, what happened, what was not verified |
| `<change>/*.png` | `drive.cjs` | the screenshots `evidence.md` shows |

`evidence.md` and the screenshots exist only when a feature was driven by hand.
How to produce all three is in the
[`verify-big-shop` skill](../.claude/skills/verify-big-shop/SKILL.md).

Only the latest run is kept; git history has the earlier ones. This repository is
public, so nothing here may show production data, real people or secrets: use the
seeded local database.

Evidence from before this folder existed is in [`specs/evidence/`](../specs/evidence).
