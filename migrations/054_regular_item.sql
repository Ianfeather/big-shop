-- The things an Account buys again and again that are in no Recipe: cereal,
-- bin bags, washing-up liquid. See CONTEXT.md's Regular Item.
--
-- A table of its own because `list` cannot remember them: clearing the Shopping
-- List deletes its rows. It holds a name rather than pointing at `ingredient`,
-- because the Global Catalog is food, and shared with every other Account.
CREATE TABLE `regular_item` (
  `id` int NOT NULL AUTO_INCREMENT COMMENT 'primary key',
  `account_id` int NOT NULL,
  `name` varchar(255) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `account_name` (`account_id`, `name`),
  CONSTRAINT `fk_regular_item_account_id` FOREIGN KEY (`account_id`) REFERENCES `account` (`id`)
);
