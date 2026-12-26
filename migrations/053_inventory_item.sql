-- What an Account has at home. See CONTEXT.md's Inventory.
--
-- One row per Ingredient per place, so butter in the fridge and butter in the
-- freezer are two rows. It points at `ingredient` rather than holding a name, so
-- that what you have can be compared with what a Recipe or the Shopping List
-- needs.
--
-- `quantity` and `unit_id` are both NULL when nobody said how much there is,
-- which is a normal state: "we have rice" is worth recording on its own.
-- `quantity` is a number, unlike `part`.`quantity`, because nothing here is
-- copied from a recipe's wording and later features need to subtract from it.
--
-- `updated_at` is when somebody last said this was true. Nothing reads it yet;
-- it is here because an inventory goes stale and the date can't be recovered
-- later.
CREATE TABLE `inventory_item` (
  `id` int NOT NULL AUTO_INCREMENT COMMENT 'primary key',
  `account_id` int NOT NULL,
  `ingredient_id` int NOT NULL,
  `location` varchar(20) NOT NULL COMMENT 'cupboard, fridge or freezer',
  `quantity` decimal(10,3) NULL COMMENT 'NULL when the amount was not given',
  `unit_id` int NULL COMMENT 'NULL exactly when quantity is',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `account_ingredient_location` (`account_id`, `ingredient_id`, `location`),
  CONSTRAINT `fk_inventory_item_account_id` FOREIGN KEY (`account_id`) REFERENCES `account` (`id`),
  CONSTRAINT `fk_inventory_item_ingredient_id` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredient` (`id`),
  CONSTRAINT `fk_inventory_item_unit_id` FOREIGN KEY (`unit_id`) REFERENCES `unit` (`id`)
);
