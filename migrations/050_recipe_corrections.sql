-- Corrections Ian asked for while checking the estimates in migration 049.
--
-- Ids were read from prod-sync-1-20261224-215442.sql. Each UPDATE repeats the
-- quantity it replaces, so a line edited since then is left alone, and running
-- this twice changes nothing the second time.

-- Braised Short Rib (114): 3 ribs to 4, and everything else by the same 4/3,
-- rounded to an amount somebody would measure.
UPDATE `part`
SET `quantity` = CASE `ingredient_id`
  WHEN 1171 THEN '4'      -- short rib, was 3
  WHEN 60 THEN '4'        -- bay leaf, was 3
  WHEN 5 THEN '4'         -- carrot, was 3
  WHEN 449 THEN '4'       -- celery stick, was 3
  WHEN 11 THEN '670'      -- ml chicken stock, was 500
  WHEN 1172 THEN '1.5'    -- cola, was 1
  WHEN 571179 THEN '7'    -- garlic cloves, was 5
  WHEN 4 THEN '3'         -- onion, was 2
  WHEN 52 THEN '2.5'      -- tbsp parsley, was 2
  WHEN 248 THEN '1.5'     -- tbsp soy sauce, was 1
  WHEN 9 THEN '2.5'       -- tbsp thyme, was 2
  WHEN 8 THEN '4'         -- tbsp tomato puree, was 3
  WHEN 81 THEN '135'      -- ml white wine, was 100
  ELSE `quantity`
END
WHERE `recipe_id` IN (SELECT `id` FROM `recipe` WHERE `id` = 114 AND `account_id` = 1)
  AND (`ingredient_id`, `quantity`) IN (
    (1171, '3'), (60, '3'), (5, '3'), (449, '3'), (11, '500'), (1172, '1'),
    (571179, '5'), (4, '2'), (52, '2'), (248, '1'), (9, '2'), (8, '3'), (81, '100')
  );

-- Pea and Pancetta Pasta (17): 500 g of fresh pasta to 400 g.
UPDATE `part` SET `quantity` = '400'
WHERE `recipe_id` IN (SELECT `id` FROM `recipe` WHERE `id` = 17 AND `account_id` = 1)
  AND `ingredient_id` = 159 AND `quantity` = '500';

-- Spaghetti and Meatballs (10): 1 kg of mince to 800 g, still half pork (21) and
-- half beef (2).
UPDATE `part` SET `quantity` = '400'
WHERE `recipe_id` IN (SELECT `id` FROM `recipe` WHERE `id` = 10 AND `account_id` = 1)
  AND `ingredient_id` IN (2, 21) AND `quantity` = '500';

-- Delete the five Recipes that were saved with a method but no ingredients:
-- Tortilleta De Camarones, Pochas Con Morcilla Y Acelgas, Garbanzo Con Chorizo,
-- Arroz Meloso De Setas and Spinach Chicken With A Warm Butterbean Salad. The
-- order is deleteRecipeData's (service/recipe.go), without `part`: a Recipe that
-- has gained an ingredient since is kept. It keeps its tags too, so every
-- statement carries the same condition.
DELETE FROM `recipe_tag`
WHERE `recipe_id` IN (
  SELECT `id` FROM `recipe`
  WHERE `account_id` = 1 AND `id` IN (510118, 510122, 540118, 540119, 600118)
    AND `id` NOT IN (SELECT `recipe_id` FROM `part`)
);

DELETE FROM `list`
WHERE `recipe_id` IN (
  SELECT `id` FROM `recipe`
  WHERE `account_id` = 1 AND `id` IN (510118, 510122, 540118, 540119, 600118)
    AND `id` NOT IN (SELECT `recipe_id` FROM `part`)
);

DELETE FROM `list_recipe`
WHERE `recipe_id` IN (
  SELECT `id` FROM `recipe`
  WHERE `account_id` = 1 AND `id` IN (510118, 510122, 540118, 540119, 600118)
    AND `id` NOT IN (SELECT `recipe_id` FROM `part`)
);

DELETE FROM `shopping_list_event`
WHERE `recipe_id` IN (
  SELECT `id` FROM `recipe`
  WHERE `account_id` = 1 AND `id` IN (510118, 510122, 540118, 540119, 600118)
    AND `id` NOT IN (SELECT `recipe_id` FROM `part`)
);

DELETE FROM `recipe`
WHERE `account_id` = 1 AND `id` IN (510118, 510122, 540118, 540119, 600118)
  AND `id` NOT IN (SELECT `recipe_id` FROM `part`);
