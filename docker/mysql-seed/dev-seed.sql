-- Local dev fixtures, applied once after migrations on a fresh database.
-- `local-dev-user` matches the default DEV_USER_ID in app.go's devUserMiddleware
-- and the mock user in hooks/use-auth.js, so the DISABLE_AUTH flow resolves to
-- a real account end-to-end. It's added to account id 1, the account that
-- migrations/008_user.sql already creates on a fresh DB.

INSERT INTO `user` (id, name, email) VALUES ('local-dev-user', 'Local Dev', 'dev@localhost');
INSERT INTO `account_user` (user_id, account_id) VALUES ('local-dev-user', 1);
-- Its identity row, and this one is easy to miss: migrations/043 backfills
-- `user_identity` from whatever is in `user` at the time, and this file runs
-- *after* every migration - so the row it inserts above is invisible to that
-- backfill. Without this line the seeded user resolves to nobody, and the whole
-- DISABLE_AUTH flow 500s on a database that looks correctly migrated.
INSERT INTO `user_identity` (subject, user_id) VALUES ('local-dev-user', 'local-dev-user');

-- The blank-name row is a deliberate sentinel for "no unit, just a count" (e.g. "2 eggs") -
-- part.unit_id is NOT NULL, so count-only ingredients still need a real unit row to point to.
--
-- kind/factor are set here at insert time rather than left to
-- migrations/019_unit_kind.sql's UPDATE-by-name. On a fresh database every
-- migration runs before this file, so that UPDATE has no rows to match and would
-- silently leave every unit 'relative' - which only shows up when a dev volume is
-- wiped and rebuilt, not on a normal run. Keep these values in step with 019.
-- default_size follows the same rule for the same reason: migrations 020-025
-- set these against production's rows, which don't exist yet when they run
-- here. Keep in step with 025.
INSERT INTO `unit` (name, kind, factor, default_size) VALUES
  ('',           'relative', NULL, NULL),
  ('gram',       'weight',      1, NULL),
  ('kilogram',   'weight',   1000, NULL),
  ('millilitre', 'volume',      1, NULL),
  ('litre',      'volume',   1000, NULL),
  ('teaspoon',   'volume',      5, NULL),
  ('tablespoon', 'volume',     15, NULL),
  ('packet',     'relative', NULL, NULL),
  ('whole',      'relative', NULL, NULL),
  ('clove',      'relative', NULL,    5),
  ('pinch',      'relative', NULL,  0.5),
  ('tin',        'relative', NULL,  400);

INSERT INTO `ingredient` (name) VALUES
  ('Spaghetti'), ('Beef Mince'), ('Onion'), ('Garlic Clove'),
  ('Chopped Tomatoes'), ('Olive Oil'), ('Salt'), ('Black Pepper'),
  ('Carrot'), ('Celery');

INSERT INTO `ingredient_department` (department_id, ingredient_id)
SELECT d.id, i.id FROM `department` d, `ingredient` i
WHERE d.name = 'vegetables' AND i.name IN ('Onion', 'Garlic Clove', 'Carrot', 'Celery');

-- Curated Base Units, Display Units and Unit Sizes, mirroring what
-- migrations/025_curated_unit_sizes.sql applies to production. Set here at
-- insert time for the same reason as unit.kind above: 025 runs before any of
-- these rows exist, so on a fresh database it matches nothing.
--
-- Without this the entire Phase 2/3 feature is unreachable locally and in e2e -
-- no Unit Size means nothing ever converts, and the tests would pass just as
-- happily with the feature deleted. A small but genuinely representative set:
-- one count-to-weight ingredient, one pack size, one density, one liquid.
UPDATE `ingredient` SET base_unit_id = (SELECT id FROM `unit` WHERE name = 'millilitre')
WHERE name = 'Olive Oil';

UPDATE `ingredient` SET display_unit_id = (SELECT id FROM `unit` WHERE name = '')
WHERE name IN ('Onion', 'Carrot');
UPDATE `ingredient` SET display_unit_id = (SELECT id FROM `unit` WHERE name = 'tin')
WHERE name = 'Chopped Tomatoes';
-- Mirrors migration 027, which gave every ground spice a teaspoon Display Unit
-- in production. It is the one case where a Display Unit is an Absolute Unit
-- reached through a density, and so the one that produces fractional totals -
-- the shape behind follow-ups.md #39's "4.444444 teaspoon".
UPDATE `ingredient` SET display_unit_id = (SELECT id FROM `unit` WHERE name = 'teaspoon')
WHERE name = 'Black Pepper';

-- Marks these as human-chosen so classification leaves them alone, mirroring
-- migration 028. Inline for the same reason as unit.kind: 028 runs before any
-- of these rows exist.
UPDATE `ingredient` SET curated = TRUE
WHERE name IN ('Olive Oil', 'Onion', 'Carrot', 'Chopped Tomatoes', 'Garlic Clove', 'Black Pepper');

-- Pantry staples, mirroring migration 032 - inline for the same reason. Two of
-- the ten seeded Ingredients, which is enough for the Shopping List's staples
-- group to have something in it locally and in e2e: without any flagged rows
-- the grouping is unreachable, and its tests would pass just as happily with
-- the feature deleted.
--
-- Black Pepper is deliberately NOT flagged, even though migration 032 flags it
-- in production. It is this seed's density/Display Unit exemplar - the one
-- ingredient that exercises grams-through-a-density-back-into-teaspoons - and
-- flagging it would bury that fixture inside a collapsed group, entangling
-- every unit-conversion test with the staples UI for no gain.
UPDATE `ingredient` SET pantry_staple = TRUE
WHERE name IN ('Olive Oil', 'Salt');

INSERT INTO `ingredient_unit_size` (ingredient_id, unit_id, size)
SELECT i.id, u.id, v.size FROM `ingredient` i, `unit` u, (
  SELECT 'Onion' AS ing, '' AS un, 150 AS size
  UNION ALL SELECT 'Carrot', '', 80
  UNION ALL SELECT 'Garlic Clove', '', 5
  UNION ALL SELECT 'Chopped Tomatoes', 'tin', 400
  UNION ALL SELECT 'Black Pepper', 'millilitre', 0.5
) v
WHERE i.name = v.ing AND u.name = v.un;

-- Macros, mirroring migration 052, inline for the same reason. Celery is left out
-- on purpose, so there is an Ingredient nobody has figures for.
INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id, v.calories, v.protein, v.carbs, v.fat FROM `ingredient` i JOIN (
  SELECT 'Spaghetti' AS name, 371 AS calories, 13.04 AS protein, 71.47 AS carbs, 1.51 AS fat
  UNION ALL SELECT 'Beef Mince', 254, 17.17, 0, 20
  UNION ALL SELECT 'Onion', 40, 1.1, 7.64, 0.1
  UNION ALL SELECT 'Garlic Clove', 149, 6.36, 30.96, 0.5
  UNION ALL SELECT 'Chopped Tomatoes', 16, 0.79, 1.57, 0.25
  UNION ALL SELECT 'Olive Oil', 813.28, 0, 0, 92
  UNION ALL SELECT 'Salt', 0, 0, 0, 0
  UNION ALL SELECT 'Black Pepper', 251, 10.39, 38.65, 3.26
  UNION ALL SELECT 'Carrot', 41, 0.93, 6.78, 0.24
) v ON v.name = i.name;

INSERT INTO `ingredient_department` (department_id, ingredient_id)
SELECT d.id, i.id FROM `department` d, `ingredient` i
WHERE d.name = 'meat and fish' AND i.name = 'Beef Mince';

INSERT INTO `ingredient_department` (department_id, ingredient_id)
SELECT d.id, i.id FROM `department` d, `ingredient` i
WHERE d.name = 'other' AND i.name IN ('Spaghetti', 'Chopped Tomatoes', 'Olive Oil', 'Salt', 'Black Pepper');

INSERT INTO `recipe` (name, slug, account_id, method) VALUES
  ('Spaghetti Bolognese', 'spaghetti-bolognese', 1,
   'Brown the mince, soften the onion and garlic, add tomatoes and simmer for 30 minutes. Serve over cooked spaghetti.');
SET @bolognese_id = LAST_INSERT_ID();

INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @bolognese_id, i.id, u.id, x.quantity FROM (
  SELECT 'Spaghetti' AS ingredient_name, 'gram' AS unit_name, '400' AS quantity
  UNION ALL SELECT 'Beef Mince', 'gram', '500'
  UNION ALL SELECT 'Onion', 'whole', '1'
  UNION ALL SELECT 'Garlic Clove', 'clove', '2'
  UNION ALL SELECT 'Chopped Tomatoes', 'gram', '800'
  UNION ALL SELECT 'Olive Oil', 'tablespoon', '1'
) x
JOIN `ingredient` i ON i.name = x.ingredient_name
JOIN `unit` u ON u.name = x.unit_name;

INSERT INTO `recipe_tag` (recipe_id, tag_name) VALUES (@bolognese_id, 'Batch Cook');

INSERT INTO `recipe` (name, slug, account_id, method) VALUES
  ('Veggie Chilli', 'veggie-chilli', 1,
   'Soften the onion, celery and garlic, add tomatoes and simmer for 20 minutes with your favourite beans.');
SET @chilli_id = LAST_INSERT_ID();

INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @chilli_id, i.id, u.id, x.quantity FROM (
  SELECT 'Onion' AS ingredient_name, 'whole' AS unit_name, '1' AS quantity
  UNION ALL SELECT 'Celery', 'whole', '2'
  UNION ALL SELECT 'Garlic Clove', 'clove', '2'
  UNION ALL SELECT 'Chopped Tomatoes', 'gram', '400'
  UNION ALL SELECT 'Olive Oil', 'tablespoon', '1'
) x
JOIN `ingredient` i ON i.name = x.ingredient_name
JOIN `unit` u ON u.name = x.unit_name;

INSERT INTO `recipe_tag` (recipe_id, tag_name) VALUES (@chilli_id, 'Vegetarian');
INSERT INTO `recipe_tag` (recipe_id, tag_name) VALUES (@chilli_id, 'Batch Cook');

-- Featured Recipes (migrations/042_featured_recipes.sql, ADR-0011).
--
-- `local-dev-user` is an admin, so the Featured checkbox on the recipe form is
-- reachable locally and in e2e. Under NEXT_PUBLIC_DISABLE_AUTH the mock user in
-- hooks/use-auth.ts *is* this row, which means the dev/e2e user is an admin -
-- deliberate, and the reason the flow is testable at all. It is also exactly
-- what must never be true of a real environment.
UPDATE `user` SET is_admin = TRUE WHERE id = 'local-dev-user';

-- The Featured Recipe itself lives in a SECOND Account, with no members.
--
-- Production's arrangement is different - ADR-0011 puts Featured Recipes in an
-- admin's own Account and rejects a member-less curated one - so this is a
-- deliberate divergence, for one reason: a fixture in account 1 cannot prove
-- the thing most likely to be got wrong. Every other read of `recipe` in this
-- codebase is scoped by account_id, so a featured lookup that copied that habit
-- would be wrong in production and still pass every test, because the caller
-- and the Featured Recipe would share an Account. Here they do not, so it
-- fails. Nothing in the application cares which Account a Featured Recipe sits
-- in; resolution is by the flag alone.
INSERT INTO `account` (id) VALUES (2);

INSERT INTO `recipe` (name, slug, account_id, featured, method) VALUES
  ('Store Cupboard Tomato Pasta', 'store-cupboard-tomato-pasta', 2, TRUE,
   'Soften the onion and garlic in the oil, add the tomatoes and simmer while the pasta cooks. Combine, and season well.');
SET @featured_id = LAST_INSERT_ID();

-- Built only from Ingredients this seed has already curated - Chopped Tomatoes
-- carries a `tin` Unit Size and a `tin` Display Unit, Onion and Garlic Clove
-- have Unit Sizes and count Display Units. That is ADR-0011's catalog rule made
-- concrete: a Featured Recipe is the first thing a new Account generates a
-- Shopping List from, so its Ingredients have to be ones that actually combine.
-- Introducing a new Ingredient here would produce a first list showing
-- uncombined Amounts, which is the one place that hurts most.
INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @featured_id, i.id, u.id, x.quantity FROM (
  SELECT 'Spaghetti' AS ingredient_name, 'gram' AS unit_name, '200' AS quantity
  UNION ALL SELECT 'Chopped Tomatoes', 'gram', '400'
  UNION ALL SELECT 'Onion', 'whole', '1'
  UNION ALL SELECT 'Garlic Clove', 'clove', '2'
  UNION ALL SELECT 'Olive Oil', 'tablespoon', '2'
) x
JOIN `ingredient` i ON i.name = x.ingredient_name
JOIN `unit` u ON u.name = x.unit_name;

INSERT INTO `recipe_tag` (recipe_id, tag_name) VALUES (@featured_id, 'Vegetarian');

-- The three starter Recipes specs/completed/sample-seeded-accounts.md's
-- Phase 1 copies into every new Account (production ids 43/112/300120 - a Go
-- slice of slugs, not the flag, so only the slug needs to match here). Same
-- Account (2) as the fixture above, for the same reason: a fixture scoped
-- only to account 1 would pass even if the featured lookup forgot to ignore
-- account_id. Local fixtures, not production content - the spec records the
-- real recipes' overlap as confirmed by the account holder directly, so this
-- doesn't claim to reproduce it, only to exercise the same mechanism with an
-- Ingredient this seed already curates.
INSERT INTO `recipe` (name, slug, account_id, featured, method) VALUES
  ('Chicken Fricassee', 'chicken-fricassee', 2, TRUE,
   'Local fixture. Brown the chicken, soften the onion, simmer in stock and cream.');
SET @chicken_id = LAST_INSERT_ID();

INSERT INTO `recipe` (name, slug, account_id, featured, method) VALUES
  ('Thai Green Curry', 'thai-green-curry', 2, TRUE,
   'Local fixture. Fry the paste, add coconut milk, simmer with the vegetables.');
SET @curry_id = LAST_INSERT_ID();

INSERT INTO `recipe` (name, slug, account_id, featured, method) VALUES
  ('Creamy Sausage Pasta', 'creamy-sausage-pasta', 2, TRUE,
   'Local fixture. Brown the sausage, soften the onion, stir through cream and pasta.');
SET @pasta_id = LAST_INSERT_ID();

-- Onion on two of the three, same curated Ingredient and Unit as the fixture
-- above - the deliberate overlap the Combine aha needs to land on a freshly
-- seeded Account's first generated list.
INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @chicken_id, i.id, u.id, '1' FROM `ingredient` i JOIN `unit` u ON u.name = 'whole' WHERE i.name = 'Onion';
INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @curry_id, i.id, u.id, '400' FROM `ingredient` i JOIN `unit` u ON u.name = 'gram' WHERE i.name = 'Chopped Tomatoes';
INSERT INTO `part` (recipe_id, ingredient_id, unit_id, quantity)
SELECT @pasta_id, i.id, u.id, '1' FROM `ingredient` i JOIN `unit` u ON u.name = 'whole' WHERE i.name = 'Onion';
