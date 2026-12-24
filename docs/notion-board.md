# The Notion board

How to read and write rows on the
[bigshop board](https://app.notion.com/p/87fae8a2ed054f2c874201e827639bd8). When to
claim, release and file a row is in
[CLAUDE.md](../CLAUDE.md#tracking-work-the-notion-board).

The `notion` MCP server reaches it. The database is
`87fae8a2ed054f2c874201e827639bd8`, and its data source, the one to create pages
under and to query, is `collection://f5066c26-2463-4017-a02d-c82c02eb23f3`.

```sql
-- notion-query-data-sources, mode: sql
SELECT "Item", "State", "Tags" FROM "collection://f5066c26-2463-4017-a02d-c82c02eb23f3"
WHERE "Item" LIKE '%<the thing you are about to build>%'
```

## State: how far an item has got

| State | Meaning |
| --- | --- |
| `backlog` | Filed, not designed. The default for anything newly noticed. |
| `spec written` | A spec exists under `specs/`, linked from the body, and nothing has been built from it. Not a claim: don't set it before the spec exists. |
| `in development` | **Claimed**, for building it or for writing its spec. The title starts `WIP `. |
| `done` | Shipped, meaning merged. |

**Always set `State` when creating a row.** Notion has no default the MCP server
can set, so a row created without one has a null State and lands in a "No Status"
column. If you find one, give it a state.

The `WIP ` prefix repeats the State on purpose: search results and page mentions
show only the title.

## Tags: why an item is not moving

A tagged item is almost always still `backlog`. A tag is never a fifth state.

| Tag | Meaning | What clears it |
| --- | --- | --- |
| `blocked` | Cannot start until something *outside the item* happens: a fact is established, or another item lands. | That thing happening. Nobody can clear it by deciding harder. |
| `needs answers` | Cannot be designed until a person decides something: a product call, a policy choice, a trade-off that isn't the implementer's. | Somebody answering. |
| `future feature` | Nothing is being waited on. Wanted, understood, and deliberately not scheduled. | Somebody choosing to do it. |

`blocked` says *go and find something out, or wait*. `needs answers` says *go and
ask someone*. `future feature` is the only one that reports no obstruction, so
don't use it for something that is stuck. A row can carry two, and can move from
one to another.

**Say in the body what is being waited on and what would resolve it.** A tag alone
tells the next reader nothing they can act on.

**Adding a tag value replaces the whole option list.** `update_data_source` takes
DDL, and `ALTER COLUMN "Tags" SET MULTI_SELECT(...)` drops any value you leave out,
silently taking it off every row that had it. Restate every existing option, then
query the tagged rows again to confirm they survived.

## The body and the title

- The body is the point of the board: the problem, what was investigated, and what
  was deliberately *not* done and why. Write it at the length it deserves. A
  one-line row is nearly worthless three months later.
- Titles keep the `#N` prefix on items that came from `follow-ups.md`, so
  cross-references in code, migrations and ADRs still resolve. New items don't need
  a number. `WIP ` goes in front of the number.
- `known-issues.md` is for a problem that was investigated and will deliberately
  not be fixed. Nothing in it is queued work.
