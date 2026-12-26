# Overlapping recipe and list writes

At fb69172, on `npm run dev:cloud` (MySQL).

| Tried | Result |
| --- | --- |
| 8 Recipes saved at once, each tagged and each using the same two new Ingredients, one of them on two lines | 8 answered 201 |
| The Shopping List made 6 times at once, from an empty list, for 2 of them | 6 answered 200, and each item is there once with the right total |
| The other 6 edited and deleted at once | 6 edits and 6 deletes answered 200 |
| One of the Recipes edited, then both deleted, on the site | "Recipe saved", then gone |

![The list has each item once](./list-generated-six-times-at-once.png)
![A Recipe with a new Ingredient on two lines](./new-ingredient-on-two-lines.png)

`drive.cjs` ended with FAIL for one reason: React's duplicate key warning, because
the Recipe page keys its Ingredient Lines by name. This change does not touch that
page.

## The tests without the fix

`concurrency_db_test.go` was run against master's code, on both databases:

| Test | TiDB 8.5.3 | MySQL 8.0 |
| --- | --- | --- |
| Deleting a Recipe while it is edited | 1213 deadlock | passes |
| Saves introducing the same Ingredient | 1048, id is null | 1213 and 1869 |
| Inventory introducing the same Ingredient | 1048, id is null | passes |
| Saving tagged Recipes at once | passes | 1213 deadlock |
| Generating the list at once | 1213 deadlock | 1213 deadlock |
| Adding to the catalog does not wait | times out | times out |
| A new Ingredient on two lines | passes | 1869 |

With the fix all of them pass on both, 8 times in a row on TiDB and 5 on MySQL
(the waiting test once there).

## Not verified

More than one node of TiDB, and production's load.
