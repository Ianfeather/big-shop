-- How many people a Recipe's quantities feed, and how many each Recipe on the
-- Shopping List is being cooked for. See CONTEXT.md's Serves and People.
--
-- Every existing row takes the default, 2. Nobody recorded a serving size
-- before this column, so it is an assumption - and a harmless one until somebody
-- changes the number of people on the list, because a Recipe goes on for as many
-- people as it serves, which is a factor of one. Correcting it is an ordinary
-- edit of the Recipe.
ALTER TABLE `recipe`
  ADD COLUMN `serves` int NOT NULL DEFAULT 2
  COMMENT 'how many people the quantities in this recipe feed';

-- The Recipes on an Account's Shopping List, one row each.
--
-- `list` could not hold `people`. Its rows are combined Ingredient Items, and
-- recipe_id there names only the first Recipe that contributed to one, so a
-- Recipe whose every Ingredient is shared with an earlier one has no row at all.
--
-- Not backfilled from `list`: service.GetStoredList reads a Recipe found only
-- there as being cooked for as many people as it serves. That covers lists
-- generated before this table existed, and any the old API writes between this
-- migration and the deploy that follows it, which a backfill would miss.
CREATE TABLE `list_recipe` (
  `account_id` int NOT NULL,
  `recipe_id` int NOT NULL,
  `people` int NOT NULL COMMENT 'how many people this recipe is being shopped for',
  PRIMARY KEY (`account_id`, `recipe_id`),
  CONSTRAINT `fk_list_recipe_account_id` FOREIGN KEY (`account_id`) REFERENCES `account` (`id`),
  CONSTRAINT `fk_list_recipe_recipe_id` FOREIGN KEY (`recipe_id`) REFERENCES `recipe` (`id`)
);
