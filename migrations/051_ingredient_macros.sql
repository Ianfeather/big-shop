-- Calories, protein, carbohydrate and fat for an Ingredient, which is what a
-- Recipe's Macros are added up from. See CONTEXT.md's Macros and ADR-0012.
--
-- Per 100 of the Ingredient's own Base Unit, for the reason ADR-0004 gives for
-- Unit Size: everything else about an Ingredient is already in that unit, so
-- nothing has to be converted a second way.
--
-- A table rather than four columns on `ingredient` because the four are known
-- together or not at all, and having no row is what says "not known".
CREATE TABLE `ingredient_macros` (
  `ingredient_id` int NOT NULL,
  `calories` decimal(6,2) NOT NULL COMMENT 'kcal per 100 of the base unit',
  `protein` decimal(6,2) NOT NULL COMMENT 'grams per 100 of the base unit',
  `carbs` decimal(6,2) NOT NULL COMMENT 'grams per 100 of the base unit, without fibre, as on a UK label',
  `fat` decimal(6,2) NOT NULL COMMENT 'grams per 100 of the base unit',
  PRIMARY KEY (`ingredient_id`),
  CONSTRAINT `fk_ingredient_macros_ingredient_id` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredient` (`id`)
);
