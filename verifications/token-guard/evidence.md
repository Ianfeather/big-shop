# Design token guard

Built on master at 9e84128 and compared with it, on the seeded local database. It was
then rebased onto the other clean-ups, where the last three literals became tokens and
the test's exceptions were removed. `checks.md` covers the rebased commit.

## The styles are the same

- Every declaration in all 39 stylesheets was compared with master after replacing
  each token with its value. All 2036 declarations outside `:root` match, which
  covers states a screenshot does not show, such as focus and hover.
- 13 pages were compared pixel by pixel with master at 320, 600 and 1280 wide.
  All 36 comparisons outside `/dev/design-system` are identical.
- `/dev/design-system` differs at all three widths. Its first Known gaps item was
  reworded. The sticky header also lands at a different scroll offset in the
  screenshot; this page is known to vary between runs. The before and after
  images at 1280 were read by eye and nothing else differed.

## The guard catches each kind of mistake

Each break was made on its own, the test was watched failing with a message naming
the token or file to fix, and the break was reverted.

| Break | Result |
| --- | --- |
| `margin-left: 10px` | fails: use `var(--space-2)` |
| `background: #F0EBF4` and `#666` | fails: use `var(--color-primary-soft)`, `var(--gray-500)` |
| `border-radius: 4px` | fails: use `var(--radius-sm)` |
| `40px` inside a font-size `clamp()` | fails: use `var(--text-display)` |
| the focus halo written out | fails: use `var(--shadow-focus)` |
| `var(--radius-small)` | fails: nothing defines it |
| a new `--radius-xl` nobody uses | fails: delete it |
| a wrong size, a wrong colour and a missing token on the design system page | fails, each showing both values |
| `gap: 4px; width: 20px; margin-top: -10px` | passes, as it should |

The full Vitest suite (519 tests), lint and typecheck passed. After that run the
guard gained its `vitest` import, which typecheck asked for; the guard, typecheck
and lint on the changed files were then run again and passed.
