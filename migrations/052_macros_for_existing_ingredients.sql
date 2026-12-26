-- What each Ingredient already in production is worth, so existing Recipes show
-- their Macros from the first deploy. New Ingredients get theirs from Recipe
-- Import (service.classifyNewIngredients).
--
-- Figures are from the USDA National Nutrient Database for Standard Reference,
-- release 28, which is in the public domain. Each line names its entry there.
-- "waste" is the share of the weight you buy that nobody eats (bone, stone, peel),
-- taken off where a Recipe usually states the whole thing. "estimate" is a food
-- the database has no good match for, set from what such products typically say on
-- the label. Carbohydrate has the fibre taken out, because the USDA counts it and a
-- UK label does not.
--
-- NOTE: matches only rows that already exist, so on a new database this does
-- nothing. docker/mysql-seed/dev-seed.sql sets the seeded Ingredients' figures.

START TRANSACTION;

-- ---- 1. Base Units for liquids that have none ---------------------------
-- As in migration 026. Only where no Unit Size exists, because one of those is
-- stated in the Base Unit and would change meaning.
UPDATE `ingredient` SET base_unit_id = (SELECT id FROM `unit` WHERE name = 'millilitre')
WHERE base_unit_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM `ingredient_unit_size` s WHERE s.ingredient_id = ingredient.id)
  AND name IN (
    'almond milk', 'apple brandy', 'balsamic vinegar', 'base gravy', 'beef stock',
    'bitter orange juice', 'brandy', 'canola oil', 'chicken stock', 'cider',
    'coconut cream', 'coconut milk', 'cola', 'custard', 'double cream',
    'extra virgin olive oil', 'fish sauce', 'fish stock', 'ghee', 'heavy cream', 'lager',
    'lamb stock', 'lemon juice', 'lime juice', 'milk', 'mirin', 'mustard oil', 'oil',
    'olive oil', 'orange juice', 'passata', 'pickle brine', 'pineapple juice',
    'plant milk', 'pork stock', 'red wine', 'rice vinegar', 'rice wine vinegar',
    'salad dressing', 'sesame oil', 'shaoxing wine', 'single cream', 'soy sauce', 'stock',
    'tamari sauce', 'vegetable oil', 'vegetable stock', 'vinegar', 'water', 'white rum',
    'white vinegar', 'white wine', 'white wine vinegar', 'worcestershire sauce'
  );

-- Unit Sizes, so "2 eggs" and "1 tablespoon of honey" can be weighed. One that is
-- already recorded always wins. They are ordinary Unit Sizes, so a Shopping List
-- can combine these Ingredients too.

-- ---- 2. The weight of one
INSERT INTO `ingredient_unit_size` (ingredient_id, unit_id, size)
SELECT i.id, u.id, v.size
FROM `ingredient` i
JOIN `unit` u ON u.name = ''
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'anchovies' AS name, 4 AS size
  UNION ALL SELECT 'apples', 150
  UNION ALL SELECT 'arbol chilli', 1
  UNION ALL SELECT 'asparagus', 20
  UNION ALL SELECT 'avocado', 200
  UNION ALL SELECT 'baby corn', 8
  UNION ALL SELECT 'bacon', 25
  UNION ALL SELECT 'bacon rashers', 25
  UNION ALL SELECT 'bacon rashers (smoked)', 25
  UNION ALL SELECT 'baguette', 250
  UNION ALL SELECT 'bay leaf', 0.2
  UNION ALL SELECT 'beetroot', 100
  UNION ALL SELECT 'bok choi', 150
  UNION ALL SELECT 'brazil nuts', 5
  UNION ALL SELECT 'bread', 40
  UNION ALL SELECT 'bread slices', 40
  UNION ALL SELECT 'broccoli', 350
  UNION ALL SELECT 'burger bun', 60
  UNION ALL SELECT 'butternut squash', 1000
  UNION ALL SELECT 'cabbage', 900
  UNION ALL SELECT 'cardamom pod', 0.2
  UNION ALL SELECT 'carrot', 80
  UNION ALL SELECT 'cassia bark', 3
  UNION ALL SELECT 'cauliflower', 600
  UNION ALL SELECT 'celeriac', 700
  UNION ALL SELECT 'celery rib', 40
  UNION ALL SELECT 'celery stick', 40
  UNION ALL SELECT 'cherry tomato', 15
  UNION ALL SELECT 'chestnut mushrooms', 15
  UNION ALL SELECT 'chicken breast', 180
  UNION ALL SELECT 'chicken leg', 250
  UNION ALL SELECT 'chicken thigh', 120
  UNION ALL SELECT 'chicken thighs (boneless)', 120
  UNION ALL SELECT 'chilli', 10
  UNION ALL SELECT 'chopped onion', 150
  UNION ALL SELECT 'chorizo', 225
  UNION ALL SELECT 'cinnamon stick', 3
  UNION ALL SELECT 'clove', 0.1
  UNION ALL SELECT 'cod fillet', 140
  UNION ALL SELECT 'courgette', 200
  UNION ALL SELECT 'cucumber', 350
  UNION ALL SELECT 'curry leaves', 0.3
  UNION ALL SELECT 'dried apricots', 8
  UNION ALL SELECT 'dried red chillies', 1
  UNION ALL SELECT 'dry red guindilla peper', 1
  UNION ALL SELECT 'duck breast', 175
  UNION ALL SELECT 'egg', 50
  UNION ALL SELECT 'egg whites', 33
  UNION ALL SELECT 'egg yolk', 18
  UNION ALL SELECT 'fennel bulb', 230
  UNION ALL SELECT 'feta', 200
  UNION ALL SELECT 'flatbreads', 70
  UNION ALL SELECT 'gherkins', 35
  UNION ALL SELECT 'ginger', 30
  UNION ALL SELECT 'green chilli', 10
  UNION ALL SELECT 'green olive', 4
  UNION ALL SELECT 'green onion', 15
  UNION ALL SELECT 'green pepper', 160
  UNION ALL SELECT 'guajillo chilli', 6
  UNION ALL SELECT 'guindilla pepper', 5
  UNION ALL SELECT 'hash browns', 50
  UNION ALL SELECT 'hispi cabbage', 500
  UNION ALL SELECT 'iberico ham or serrano ham', 15
  UNION ALL SELECT 'instant yeast', 7
  UNION ALL SELECT 'italian pork sausages', 70
  UNION ALL SELECT 'italian spiced sausages', 70
  UNION ALL SELECT 'jalapeno', 15
  UNION ALL SELECT 'kaffir lime leaves', 0.5
  UNION ALL SELECT 'king prawns', 12
  UNION ALL SELECT 'kiwi', 90
  UNION ALL SELECT 'lamb chop', 110
  UNION ALL SELECT 'lamb meatballs', 30
  UNION ALL SELECT 'lasagne sheets', 15
  UNION ALL SELECT 'leek', 200
  UNION ALL SELECT 'lemon', 100
  UNION ALL SELECT 'lemongrass', 15
  UNION ALL SELECT 'lettuce', 300
  UNION ALL SELECT 'lime', 70
  UNION ALL SELECT 'mango', 300
  UNION ALL SELECT 'mint', 5
  UNION ALL SELECT 'morcilla', 100
  UNION ALL SELECT 'mozzarella', 125
  UNION ALL SELECT 'mushrooms', 15
  UNION ALL SELECT 'new potato', 50
  UNION ALL SELECT 'noodles', 60
  UNION ALL SELECT 'olive', 4
  UNION ALL SELECT 'onion', 150
  UNION ALL SELECT 'orange', 180
  UNION ALL SELECT 'orange pepper', 160
  UNION ALL SELECT 'pak choi', 150
  UNION ALL SELECT 'paneer', 225
  UNION ALL SELECT 'parsnip', 130
  UNION ALL SELECT 'passion fruit', 35
  UNION ALL SELECT 'pear', 170
  UNION ALL SELECT 'pecan', 2
  UNION ALL SELECT 'peeled shrimp', 12
  UNION ALL SELECT 'pepperoni', 3
  UNION ALL SELECT 'plum tomato', 70
  UNION ALL SELECT 'pork chop', 200
  UNION ALL SELECT 'pork fillet', 450
  UNION ALL SELECT 'portobello mushrooms', 80
  UNION ALL SELECT 'potato', 180
  UNION ALL SELECT 'prawns', 10
  UNION ALL SELECT 'puff pastry', 320
  UNION ALL SELECT 'pumpkin', 3000
  UNION ALL SELECT 'rack of ribs', 900
  UNION ALL SELECT 'radish', 15
  UNION ALL SELECT 'red chilli', 10
  UNION ALL SELECT 'red onion', 150
  UNION ALL SELECT 'red pepper', 160
  UNION ALL SELECT 'romaine lettuce', 300
  UNION ALL SELECT 'rosemary', 5
  UNION ALL SELECT 'round gow gee wrappers', 8
  UNION ALL SELECT 'salmon', 130
  UNION ALL SELECT 'sausage', 67
  UNION ALL SELECT 'savoy cabbage', 800
  UNION ALL SELECT 'scotch bonnet pepper', 10
  UNION ALL SELECT 'seabass fillets', 100
  UNION ALL SELECT 'shallot', 40
  UNION ALL SELECT 'shiitake mushrooms', 15
  UNION ALL SELECT 'short rib', 400
  UNION ALL SELECT 'shortcrust pastry', 320
  UNION ALL SELECT 'sirloin steak', 227
  UNION ALL SELECT 'smarties tubes', 38
  UNION ALL SELECT 'spanish black pudding', 100
  UNION ALL SELECT 'spanish onion', 200
  UNION ALL SELECT 'spring greens', 250
  UNION ALL SELECT 'spring onion', 15
  UNION ALL SELECT 'spring roll wrappers', 15
  UNION ALL SELECT 'strawberries', 12
  UNION ALL SELECT 'streaky bacon', 15
  UNION ALL SELECT 'swede', 600
  UNION ALL SELECT 'sweet potato', 200
  UNION ALL SELECT 'swiss chard leaf', 45
  UNION ALL SELECT 'tenderstem broccoli', 15
  UNION ALL SELECT 'thai basil leaves', 0.5
  UNION ALL SELECT 'thin egg noodles', 60
  UNION ALL SELECT 'thyme', 3
  UNION ALL SELECT 'tiger prawn', 15
  UNION ALL SELECT 'tomatillos', 35
  UNION ALL SELECT 'tomato', 120
  UNION ALL SELECT 'tortilla wraps', 62
  UNION ALL SELECT 'walnut halves', 2
  UNION ALL SELECT 'water biscuits', 7
  UNION ALL SELECT 'white bread', 40
  UNION ALL SELECT 'whole chicken', 1500
  UNION ALL SELECT 'yellow peppers', 160
) v ON v.name = i.name
WHERE COALESCE(base.name, 'gram') = 'gram'
ON DUPLICATE KEY UPDATE ingredient_unit_size.ingredient_id = ingredient_unit_size.ingredient_id;

-- ---- 3. Grams per millilitre
INSERT INTO `ingredient_unit_size` (ingredient_id, unit_id, size)
SELECT i.id, u.id, v.size
FROM `ingredient` i
JOIN `unit` u ON u.name = 'millilitre'
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'allspice' AS name, 0.45 AS size
  UNION ALL SELECT 'apricot jam', 1.3
  UNION ALL SELECT 'asafetida', 0.5
  UNION ALL SELECT 'baking powder', 0.9
  UNION ALL SELECT 'basil', 0.2
  UNION ALL SELECT 'bbq sauce', 1.1
  UNION ALL SELECT 'bicarbonate of soda', 0.9
  UNION ALL SELECT 'black mustard seed', 0.6
  UNION ALL SELECT 'black pepper', 0.5
  UNION ALL SELECT 'black sesame seeds', 0.6
  UNION ALL SELECT 'breadcrumbs', 0.4
  UNION ALL SELECT 'brown sugar', 0.8
  UNION ALL SELECT 'browning sauce', 1.2
  UNION ALL SELECT 'butter', 0.95
  UNION ALL SELECT 'capers', 0.6
  UNION ALL SELECT 'caster sugar', 0.85
  UNION ALL SELECT 'cayenne pepper', 0.5
  UNION ALL SELECT 'cayenne powder', 0.5
  UNION ALL SELECT 'chaat masala', 0.5
  UNION ALL SELECT 'cheese', 0.4
  UNION ALL SELECT 'chermoula paste', 1.0
  UNION ALL SELECT 'chia seeds', 0.6
  UNION ALL SELECT 'chickpea flour', 0.55
  UNION ALL SELECT 'chilli flakes', 0.4
  UNION ALL SELECT 'chilli powder', 0.5
  UNION ALL SELECT 'chipotle chilli powder', 0.5
  UNION ALL SELECT 'chives', 0.2
  UNION ALL SELECT 'chopped fresh flat leaf parsley', 0.27
  UNION ALL SELECT 'clove', 0.45
  UNION ALL SELECT 'coarse grain mustard', 1.05
  UNION ALL SELECT 'coconut oil', 0.92
  UNION ALL SELECT 'coriander', 0.2
  UNION ALL SELECT 'coriander cilantro leaves', 0.2
  UNION ALL SELECT 'coriander seeds', 0.45
  UNION ALL SELECT 'cornflour', 0.6
  UNION ALL SELECT 'creme fraiche', 1.0
  UNION ALL SELECT 'crushed chillies', 0.4
  UNION ALL SELECT 'cumin seeds', 0.5
  UNION ALL SELECT 'curry mix powder', 0.5
  UNION ALL SELECT 'curry powder', 0.5
  UNION ALL SELECT 'deggi mirch', 0.5
  UNION ALL SELECT 'demerera sugar', 0.8
  UNION ALL SELECT 'dijon mustard', 1.05
  UNION ALL SELECT 'dill', 0.27
  UNION ALL SELECT 'dried oregano', 0.2
  UNION ALL SELECT 'dried thyme', 0.2
  UNION ALL SELECT 'fennel seeds', 0.45
  UNION ALL SELECT 'fenugreek seeds', 0.7
  UNION ALL SELECT 'fritada', 1.0
  UNION ALL SELECT 'furikake seasoning', 0.4
  UNION ALL SELECT 'garam masala', 0.5
  UNION ALL SELECT 'garlic powder', 0.55
  UNION ALL SELECT 'ginger', 0.6
  UNION ALL SELECT 'ginger & garlic paste', 1.1
  UNION ALL SELECT 'gochugaru', 0.4
  UNION ALL SELECT 'gochujang paste', 1.2
  UNION ALL SELECT 'golden syrup', 1.4
  UNION ALL SELECT 'gram flour', 0.55
  UNION ALL SELECT 'granulated sugar', 0.85
  UNION ALL SELECT 'ground almonds', 0.45
  UNION ALL SELECT 'ground cinnamon', 0.5
  UNION ALL SELECT 'ground coriander', 0.5
  UNION ALL SELECT 'ground cumin', 0.5
  UNION ALL SELECT 'ground flaxseed', 0.5
  UNION ALL SELECT 'ground star anise', 0.5
  UNION ALL SELECT 'gruyere cheese', 0.4
  UNION ALL SELECT 'guacamole', 1.0
  UNION ALL SELECT 'harissa paste', 1.0
  UNION ALL SELECT 'hoisin sauce', 1.15
  UNION ALL SELECT 'honey', 1.4
  UNION ALL SELECT 'icing sugar', 0.55
  UNION ALL SELECT 'instant yeast', 0.65
  UNION ALL SELECT 'italian mixed herbs', 0.2
  UNION ALL SELECT 'jaggery or date palm sugar', 0.8
  UNION ALL SELECT 'jerk marinade', 1.1
  UNION ALL SELECT 'jerk seasoning', 0.5
  UNION ALL SELECT 'kabab masala', 0.5
  UNION ALL SELECT 'kashmiri chilli powder', 0.5
  UNION ALL SELECT 'kasuri methi', 0.1
  UNION ALL SELECT 'ketchup', 1.1
  UNION ALL SELECT 'korma paste', 1.1
  UNION ALL SELECT 'laksa spice paste', 1.1
  UNION ALL SELECT 'light soft brown sugar', 0.8
  UNION ALL SELECT 'liquid smoke', 1.0
  UNION ALL SELECT 'mango powder (amchur)', 0.5
  UNION ALL SELECT 'maple syrup', 1.32
  UNION ALL SELECT 'margarine', 0.95
  UNION ALL SELECT 'marmite', 1.2
  UNION ALL SELECT 'mascarpone', 1.0
  UNION ALL SELECT 'massaman curry paste', 1.1
  UNION ALL SELECT 'mayonnaise', 0.94
  UNION ALL SELECT 'mint', 0.27
  UNION ALL SELECT 'mixed herbs', 0.2
  UNION ALL SELECT 'mixed seeds', 0.55
  UNION ALL SELECT 'monterey jack', 0.4
  UNION ALL SELECT 'muscovado sugar', 0.8
  UNION ALL SELECT 'mustard seeds', 0.6
  UNION ALL SELECT 'natural yoghurt', 1.03
  UNION ALL SELECT 'nduja', 1.0
  UNION ALL SELECT 'nutmeg', 0.5
  UNION ALL SELECT 'oats', 0.4
  UNION ALL SELECT 'onion paste', 1.0
  UNION ALL SELECT 'onion powder', 0.55
  UNION ALL SELECT 'onion seeds', 0.5
  UNION ALL SELECT 'oo flour', 0.53
  UNION ALL SELECT 'orange zest', 0.4
  UNION ALL SELECT 'oregano', 0.2
  UNION ALL SELECT 'oyster sauce', 1.2
  UNION ALL SELECT 'panch phoran', 0.5
  UNION ALL SELECT 'paprika', 0.5
  UNION ALL SELECT 'parmesan', 0.4
  UNION ALL SELECT 'parsley', 0.27
  UNION ALL SELECT 'peanut butter', 1.0
  UNION ALL SELECT 'peppercorns', 0.5
  UNION ALL SELECT 'pesto', 1.0
  UNION ALL SELECT 'pimentón de la vera dulce', 0.5
  UNION ALL SELECT 'pimentón picante', 0.5
  UNION ALL SELECT 'pine nuts', 0.55
  UNION ALL SELECT 'plain flour', 0.53
  UNION ALL SELECT 'pomegranate seeds', 0.6
  UNION ALL SELECT 'pumpkin seeds', 0.55
  UNION ALL SELECT 'raisins', 0.6
  UNION ALL SELECT 'rolled oats', 0.4
  UNION ALL SELECT 'rosemary', 0.2
  UNION ALL SELECT 'saffron', 0.2
  UNION ALL SELECT 'sage', 0.2
  UNION ALL SELECT 'salsa', 1.05
  UNION ALL SELECT 'salt', 1.2
  UNION ALL SELECT 'sea salt', 1.2
  UNION ALL SELECT 'self raising flour', 0.53
  UNION ALL SELECT 'sesame seeds', 0.6
  UNION ALL SELECT 'sliced almonds', 0.4
  UNION ALL SELECT 'slivered almonds', 0.45
  UNION ALL SELECT 'smoked paprika', 0.5
  UNION ALL SELECT 'sour cream', 1.0
  UNION ALL SELECT 'sri lankan curry paste', 1.1
  UNION ALL SELECT 'sriracha sauce', 1.1
  UNION ALL SELECT 'strawberry jam', 1.3
  UNION ALL SELECT 'sugar', 0.85
  UNION ALL SELECT 'sunflower seeds', 0.55
  UNION ALL SELECT 'sweet paprika', 0.5
  UNION ALL SELECT 'szechuan pepper', 0.4
  UNION ALL SELECT 'table salt', 1.2
  UNION ALL SELECT 'tarragon', 0.2
  UNION ALL SELECT 'thai basil leaves', 0.2
  UNION ALL SELECT 'thai green curry paste', 1.1
  UNION ALL SELECT 'thai red curry paste', 1.1
  UNION ALL SELECT 'thyme', 0.2
  UNION ALL SELECT 'tomato paste', 1.1
  UNION ALL SELECT 'tomato puree', 1.1
  UNION ALL SELECT 'tomato soffrito', 1.0
  UNION ALL SELECT 'turmeric', 0.55
  UNION ALL SELECT 'unsalted butter', 0.95
  UNION ALL SELECT 'vanilla extract', 0.88
  UNION ALL SELECT 'white bread flour', 0.53
  UNION ALL SELECT 'white miso', 1.15
  UNION ALL SELECT 'white pepper', 0.5
  UNION ALL SELECT 'white peppercorns', 0.5
  UNION ALL SELECT 'white sesame seed', 0.6
  UNION ALL SELECT 'wholemeal flour', 0.53
  UNION ALL SELECT 'yoghurt', 1.03
) v ON v.name = i.name
WHERE COALESCE(base.name, 'gram') = 'gram'
ON DUPLICATE KEY UPDATE ingredient_unit_size.ingredient_id = ingredient_unit_size.ingredient_id;

-- ---- 4. Drained tins, which are far from the 400 g a tin is otherwise taken to be
INSERT INTO `ingredient_unit_size` (ingredient_id, unit_id, size)
SELECT i.id, u.id, v.size
FROM `ingredient` i
JOIN `unit` u ON u.name = 'tin'
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'anchovies' AS name, 30 AS size
  UNION ALL SELECT 'sweetcorn', 160
  UNION ALL SELECT 'tuna', 110
) v ON v.name = i.name
WHERE COALESCE(base.name, 'gram') = 'gram'
ON DUPLICATE KEY UPDATE ingredient_unit_size.ingredient_id = ingredient_unit_size.ingredient_id;

-- ---- 5. Slices
INSERT INTO `ingredient_unit_size` (ingredient_id, unit_id, size)
SELECT i.id, u.id, v.size
FROM `ingredient` i
JOIN `unit` u ON u.name = 'slice'
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'bread' AS name, 40 AS size
  UNION ALL SELECT 'bread slices', 40
  UNION ALL SELECT 'iberico ham or serrano ham', 15
  UNION ALL SELECT 'pepperoni', 3
  UNION ALL SELECT 'white bread', 40
) v ON v.name = i.name
WHERE COALESCE(base.name, 'gram') = 'gram'
ON DUPLICATE KEY UPDATE ingredient_unit_size.ingredient_id = ingredient_unit_size.ingredient_id;

-- ---- 6. Macros ---------------------------------------------------------
-- Stated here per 100 g. `density` turns that into per 100 ml where the Base Unit
-- is the millilitre, which the row decides rather than this file: Recipe Import has
-- classified some of these Ingredients since the last curated migration.
INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id,
  v.calories * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.protein * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.carbs * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.fat * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END
FROM `ingredient` i
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'achiote paste' AS name, 170 AS calories, 4 AS protein, 25 AS carbs, 5 AS fat, 1 AS density  -- estimate
  UNION ALL SELECT 'allspice', 263, 6.09, 50.52, 8.69, 0.45  -- USDA 02001
  UNION ALL SELECT 'almond milk', 15, 0.59, 0.58, 1.1, 1  -- USDA 14091
  UNION ALL SELECT 'anchovies', 210, 28.89, 0, 9.71, 1  -- USDA 15002
  UNION ALL SELECT 'apple brandy', 231, 0, 0, 0, 0.95  -- USDA 14037
  UNION ALL SELECT 'apples', 46.8, 0.23, 10.27, 0.15, 1  -- USDA 09003, 10% waste
  UNION ALL SELECT 'apricot jam', 242, 0.7, 64.1, 0.2, 1.3  -- USDA 19719
  UNION ALL SELECT 'arbol chilli', 318, 12.01, 29.43, 17.27, 1  -- USDA 02031
  UNION ALL SELECT 'arborio rice', 360, 6.61, 77.94, 0.58, 1  -- USDA 20050
  UNION ALL SELECT 'arrocina beans', 114, 7.26, 16.4, 0.29, 1  -- USDA 16051
  UNION ALL SELECT 'asafetida', 297, 4, 64, 1, 0.5  -- estimate
  UNION ALL SELECT 'asparagus', 20, 2.2, 1.78, 0.12, 1  -- USDA 11011
  UNION ALL SELECT 'avocado', 118.4, 1.48, 1.35, 10.85, 1  -- USDA 09037, 26% waste
  UNION ALL SELECT 'baby corn', 67, 2.29, 12.34, 1.22, 1  -- USDA 11172
  UNION ALL SELECT 'bacon', 417, 12.62, 1.28, 39.69, 1  -- USDA 10123
  UNION ALL SELECT 'bacon rashers', 417, 12.62, 1.28, 39.69, 1  -- USDA 10123
  UNION ALL SELECT 'bacon rashers (smoked)', 417, 12.62, 1.28, 39.69, 1  -- USDA 10123
  UNION ALL SELECT 'baguette', 272, 10.75, 49.68, 2.42, 1  -- USDA 18029
  UNION ALL SELECT 'baking powder', 97, 0.1, 44.7, 0.4, 0.9  -- USDA 18371
  UNION ALL SELECT 'balsamic vinegar', 88, 0.49, 17.03, 0, 1.06  -- USDA 02069
  UNION ALL SELECT 'base gravy', 60, 1.2, 6, 3.5, 1  -- estimate
  UNION ALL SELECT 'basil', 23, 3.15, 1.05, 0.64, 0.2  -- USDA 02044
  UNION ALL SELECT 'basmati rice', 365, 7.13, 78.65, 0.66, 1  -- USDA 20044
  UNION ALL SELECT 'bay leaf', 313, 7.61, 48.67, 8.36, 1  -- USDA 02004
  UNION ALL SELECT 'bbq sauce', 172, 0.82, 39.87, 0.63, 1.1  -- USDA 06150
  UNION ALL SELECT 'beef brisket', 251, 18.42, 0, 19.06, 1  -- USDA 13803
  UNION ALL SELECT 'beef flank steak', 165, 21.22, 0, 8.29, 1  -- USDA 13065
  UNION ALL SELECT 'beef joint', 156, 20.16, 0, 7.73, 1  -- USDA 13487
  UNION ALL SELECT 'beef mince', 254, 17.17, 0, 20, 1  -- USDA 23572
  UNION ALL SELECT 'beef stock', 13, 1.97, 1.2, 0.09, 1  -- USDA 06170
  UNION ALL SELECT 'beetroot', 43, 1.61, 6.76, 0.17, 1  -- USDA 11080
  UNION ALL SELECT 'bicarbonate of soda', 0, 0, 0, 0, 0.9  -- USDA 18372
  UNION ALL SELECT 'bitter orange juice', 45, 0.7, 10.2, 0.2, 1.04  -- USDA 09206
  UNION ALL SELECT 'black mustard seed', 508, 26.08, 15.89, 36.24, 0.6  -- USDA 02024
  UNION ALL SELECT 'black pepper', 251, 10.39, 38.65, 3.26, 0.5  -- USDA 02030
  UNION ALL SELECT 'black sesame seeds', 573, 17.73, 11.65, 49.67, 0.6  -- USDA 12023
  UNION ALL SELECT 'black urad daal', 341, 25.21, 40.69, 1.64, 1  -- USDA 16083
  UNION ALL SELECT 'bok choi', 13, 1.5, 1.18, 0.2, 1  -- USDA 11116
  UNION ALL SELECT 'bomba rice', 358, 6.5, 79.15, 0.52, 1  -- USDA 20452
  UNION ALL SELECT 'boneless pork shoulder', 186, 17.42, 0, 12.36, 1  -- USDA 10080
  UNION ALL SELECT 'brandy', 231, 0, 0, 0, 0.95  -- USDA 14037
  UNION ALL SELECT 'brazil nuts', 659, 14.32, 4.24, 67.1, 1  -- USDA 12078
  UNION ALL SELECT 'bread', 266, 8.85, 46.72, 3.33, 1  -- USDA 18069
  UNION ALL SELECT 'bread slices', 266, 8.85, 46.72, 3.33, 1  -- USDA 18069
  UNION ALL SELECT 'breadcrumbs', 395, 13.35, 67.48, 5.3, 0.4  -- USDA 18079
  UNION ALL SELECT 'broccoli', 34, 2.82, 4.04, 0.37, 1  -- USDA 11090
  UNION ALL SELECT 'brown rice', 367, 7.54, 72.65, 3.2, 1  -- USDA 20036
  UNION ALL SELECT 'brown sugar', 380, 0.12, 98.09, 0, 0.8  -- USDA 19334
  UNION ALL SELECT 'browning sauce', 200, 0, 50, 0, 1.2  -- estimate
  UNION ALL SELECT 'buckwheat', 343, 13.25, 61.5, 3.4, 1  -- USDA 20008
  UNION ALL SELECT 'burger bun', 279, 9.77, 48.32, 3.91, 1  -- USDA 18350
  UNION ALL SELECT 'butter', 717, 0.85, 0.06, 81.11, 0.95  -- USDA 01145
  UNION ALL SELECT 'butterbean', 79, 4.93, 10.11, 0.17, 1  -- USDA 16073
  UNION ALL SELECT 'butternut squash', 37.8, 0.84, 8.14, 0.08, 1  -- USDA 11485, 16% waste
  UNION ALL SELECT 'cabbage', 25, 1.28, 3.3, 0.1, 1  -- USDA 11109
  UNION ALL SELECT 'canola oil', 884, 0, 0, 100, 0.92  -- USDA 04582
  UNION ALL SELECT 'capers', 23, 2.36, 1.69, 0.86, 0.6  -- USDA 02054
  UNION ALL SELECT 'cardamom pod', 311, 10.76, 40.47, 6.7, 1  -- USDA 02006
  UNION ALL SELECT 'carrot', 41, 0.93, 6.78, 0.24, 1  -- USDA 11124
  UNION ALL SELECT 'cashew nuts', 553, 18.22, 26.89, 43.85, 1  -- USDA 12087
  UNION ALL SELECT 'cassia bark', 247, 3.99, 27.49, 1.24, 1  -- USDA 02010
  UNION ALL SELECT 'caster sugar', 387, 0, 99.98, 0, 0.85  -- USDA 19335
  UNION ALL SELECT 'cauliflower', 25, 1.92, 2.97, 0.28, 1  -- USDA 11135
  UNION ALL SELECT 'cayenne pepper', 318, 12.01, 29.43, 17.27, 0.5  -- USDA 02031
  UNION ALL SELECT 'cayenne powder', 318, 12.01, 29.43, 17.27, 0.5  -- USDA 02031
  UNION ALL SELECT 'celeriac', 36.12, 1.29, 6.36, 0.26, 1  -- USDA 11141, 14% waste
  UNION ALL SELECT 'celery rib', 16, 0.69, 1.37, 0.17, 1  -- USDA 11143
  UNION ALL SELECT 'celery stick', 16, 0.69, 1.37, 0.17, 1  -- USDA 11143
  UNION ALL SELECT 'chaat masala', 325, 14.29, 2.63, 14.01, 0.5  -- USDA 02015
  UNION ALL SELECT 'chanterelle mushrooms', 38, 1.49, 3.06, 0.53, 1  -- USDA 11239
  UNION ALL SELECT 'cheese', 404, 22.87, 3.09, 33.31, 0.4  -- USDA 01009
  UNION ALL SELECT 'chermoula paste', 280, 3, 8, 26, 1  -- estimate
  UNION ALL SELECT 'cherry tomato', 18, 0.88, 2.69, 0.2, 1  -- USDA 11529
  UNION ALL SELECT 'chestnut mushrooms', 22, 2.5, 3.7, 0.1, 1  -- USDA 11266
  UNION ALL SELECT 'chia seeds', 486, 16.54, 7.72, 30.74, 0.6  -- USDA 12006
  UNION ALL SELECT 'chicken', 146.2, 12.65, 0, 10.24, 1  -- USDA 05006, 32% waste
  UNION ALL SELECT 'chicken bones', 0, 0, 0, 0, 1  -- nothing to count
  UNION ALL SELECT 'chicken breast', 120, 22.5, 0, 2.62, 1  -- USDA 05062
  UNION ALL SELECT 'chicken leg', 156.22, 11.95, 0.12, 11.64, 1  -- USDA 05075, 27% waste
  UNION ALL SELECT 'chicken stock', 6, 0.7, 0.4, 0.2, 1  -- estimate
  UNION ALL SELECT 'chicken thigh', 221, 16.52, 0.25, 16.61, 1  -- USDA 05091
  UNION ALL SELECT 'chicken thighs (boneless)', 121, 19.66, 0, 4.12, 1  -- USDA 05096
  UNION ALL SELECT 'chickpea', 88, 4.92, 9.09, 1.95, 1  -- USDA 16058
  UNION ALL SELECT 'chickpea flour', 387, 22.39, 47.02, 6.69, 0.55  -- USDA 16157
  UNION ALL SELECT 'chilli', 40, 1.87, 7.31, 0.44, 1  -- USDA 11819
  UNION ALL SELECT 'chilli flakes', 318, 12.01, 29.43, 17.27, 0.4  -- USDA 02031
  UNION ALL SELECT 'chilli powder', 282, 13.46, 14.9, 14.28, 0.5  -- USDA 02009
  UNION ALL SELECT 'chipotle chilli powder', 282, 13.46, 14.9, 14.28, 0.5  -- USDA 02009
  UNION ALL SELECT 'chives', 30, 3.27, 1.85, 0.73, 0.2  -- USDA 11156
  UNION ALL SELECT 'chopped fresh flat leaf parsley', 36, 2.97, 3.03, 0.79, 0.27  -- USDA 11297
) v ON v.name = i.name;

INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id,
  v.calories * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.protein * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.carbs * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.fat * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END
FROM `ingredient` i
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'chopped onion' AS name, 40 AS calories, 1.1 AS protein, 7.64 AS carbs, 0.1 AS fat, 1 AS density  -- USDA 11282
  UNION ALL SELECT 'chopped tomatoes', 16, 0.79, 1.57, 0.25, 1  -- USDA 11531
  UNION ALL SELECT 'chorizo', 455, 24.1, 1.86, 38.27, 1  -- USDA 07019
  UNION ALL SELECT 'chuck steak', 249, 19.14, 0, 18.57, 1  -- USDA 13811
  UNION ALL SELECT 'cider', 43, 0.46, 3.55, 0, 1  -- USDA 14003
  UNION ALL SELECT 'cinnamon stick', 247, 3.99, 27.49, 1.24, 1  -- USDA 02010
  UNION ALL SELECT 'clove', 274, 5.97, 31.63, 13, 0.45  -- USDA 02011
  UNION ALL SELECT 'coarse grain mustard', 60, 3.74, 1.83, 3.34, 1.05  -- USDA 02046
  UNION ALL SELECT 'coconut block', 684, 5.3, 21.52, 69.08, 1  -- USDA 12177
  UNION ALL SELECT 'coconut cream', 197, 2, 4, 19, 1  -- estimate
  UNION ALL SELECT 'coconut flakes', 660, 6.88, 7.35, 64.53, 1  -- USDA 12108
  UNION ALL SELECT 'coconut milk', 197, 2.02, 2.81, 21.33, 1  -- USDA 12118
  UNION ALL SELECT 'coconut oil', 892, 0, 0, 99.06, 0.92  -- USDA 04047
  UNION ALL SELECT 'cod fillet', 82, 17.81, 0, 0.67, 1  -- USDA 15015
  UNION ALL SELECT 'cola', 42, 0, 10.36, 0.25, 1.04  -- USDA 14148
  UNION ALL SELECT 'cooked rice', 130, 2.69, 27.77, 0.28, 1  -- USDA 20045
  UNION ALL SELECT 'coriander', 23, 2.13, 0.87, 0.52, 0.2  -- USDA 11165
  UNION ALL SELECT 'coriander cilantro leaves', 23, 2.13, 0.87, 0.52, 0.2  -- USDA 11165
  UNION ALL SELECT 'coriander seeds', 298, 12.37, 13.09, 17.77, 0.45  -- USDA 02013
  UNION ALL SELECT 'cornflour', 381, 0.26, 90.37, 0.05, 0.6  -- USDA 20027
  UNION ALL SELECT 'cottage cheese', 98, 11.12, 3.38, 4.3, 1  -- USDA 01012
  UNION ALL SELECT 'courgette', 17, 1.21, 2.11, 0.32, 1  -- USDA 11477
  UNION ALL SELECT 'couscous', 376, 12.76, 72.43, 0.64, 1  -- USDA 20028
  UNION ALL SELECT 'creamed cocounut', 684, 5.3, 21.52, 69.08, 1  -- USDA 12177
  UNION ALL SELECT 'creme fraiche', 300, 2.2, 2.5, 30, 1  -- estimate
  UNION ALL SELECT 'crushed chillies', 318, 12.01, 29.43, 17.27, 0.4  -- USDA 02031
  UNION ALL SELECT 'cucumber', 15, 0.65, 3.13, 0.11, 1  -- USDA 11205
  UNION ALL SELECT 'cumin seeds', 375, 17.81, 33.74, 22.27, 0.5  -- USDA 02014
  UNION ALL SELECT 'curly kale', 49, 4.28, 5.15, 0.93, 1  -- USDA 11233
  UNION ALL SELECT 'curly pasta', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'curry leaves', 108, 6, 12, 1, 1  -- estimate
  UNION ALL SELECT 'curry mix powder', 325, 14.29, 2.63, 14.01, 0.5  -- USDA 02015
  UNION ALL SELECT 'curry powder', 325, 14.29, 2.63, 14.01, 0.5  -- USDA 02015
  UNION ALL SELECT 'custard', 100, 2.8, 15, 3, 1.05  -- estimate
  UNION ALL SELECT 'deggi mirch', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'demerera sugar', 380, 0.12, 98.09, 0, 0.8  -- USDA 19334
  UNION ALL SELECT 'diced lamb', 206, 18.64, 0.13, 14.52, 1  -- USDA 17072
  UNION ALL SELECT 'diced pork shoulder', 186, 17.42, 0, 12.36, 1  -- USDA 10080
  UNION ALL SELECT 'dijon mustard', 60, 3.74, 1.83, 3.34, 1.05  -- USDA 02046
  UNION ALL SELECT 'dill', 43, 3.46, 4.92, 1.12, 0.27  -- USDA 02045
  UNION ALL SELECT 'double cream', 467, 1.6, 1.7, 50.5, 1  -- estimate
  UNION ALL SELECT 'dried apricots', 241, 3.39, 55.34, 0.51, 1  -- USDA 09032
  UNION ALL SELECT 'dried cranberries', 308, 0.17, 77.5, 1.09, 1  -- USDA 09079
  UNION ALL SELECT 'dried oregano', 265, 9, 26.42, 4.28, 0.2  -- USDA 02027
  UNION ALL SELECT 'dried quinoa', 368, 14.12, 57.16, 6.07, 1  -- USDA 20035
  UNION ALL SELECT 'dried red chillies', 318, 12.01, 29.43, 17.27, 1  -- USDA 02031
  UNION ALL SELECT 'dried thyme', 276, 9.11, 26.94, 7.43, 0.2  -- USDA 02042
  UNION ALL SELECT 'dry red guindilla peper', 318, 12.01, 29.43, 17.27, 1  -- USDA 02031
  UNION ALL SELECT 'dry roasted peanuts', 587, 24.35, 12.86, 49.66, 1  -- USDA 16390
  UNION ALL SELECT 'duck breast', 211, 17.42, 0, 15.2, 1  -- USDA 05144
  UNION ALL SELECT 'edamame beans', 109, 11.22, 2.81, 4.73, 1  -- USDA 11211
  UNION ALL SELECT 'egg', 143, 12.56, 0.72, 9.51, 1  -- USDA 01123
  UNION ALL SELECT 'egg whites', 52, 10.9, 0.73, 0.17, 1  -- USDA 01124
  UNION ALL SELECT 'egg yolk', 322, 15.86, 3.59, 26.54, 1  -- USDA 01125
  UNION ALL SELECT 'extra firm smoked tofu', 83, 9.98, 0.18, 5.26, 1  -- USDA 16159
  UNION ALL SELECT 'extra virgin olive oil', 884, 0, 0, 100, 0.92  -- USDA 04053
  UNION ALL SELECT 'fennel bulb', 31, 1.24, 4.2, 0.2, 1  -- USDA 11957
  UNION ALL SELECT 'fennel seeds', 345, 15.8, 12.49, 14.87, 0.45  -- USDA 02018
  UNION ALL SELECT 'fenugreek seeds', 323, 23, 33.75, 6.41, 0.7  -- USDA 02019
  UNION ALL SELECT 'feta', 264, 14.21, 4.09, 21.28, 1  -- USDA 01019
  UNION ALL SELECT 'fish mix', 125, 18, 0, 6, 1  -- estimate
  UNION ALL SELECT 'fish sauce', 35, 5.06, 3.64, 0.01, 1.2  -- USDA 06179
  UNION ALL SELECT 'fish stock', 16, 2.26, 0, 0.81, 1  -- USDA 06174
  UNION ALL SELECT 'flatbreads', 275, 9.1, 53.5, 1.2, 1  -- USDA 18041
  UNION ALL SELECT 'french fries', 147, 2.24, 22.91, 4.66, 1  -- USDA 11402
  UNION ALL SELECT 'fresh pasta', 288, 11.31, 54.73, 2.3, 1  -- USDA 20093
  UNION ALL SELECT 'fritada', 85, 1.5, 7, 5.5, 1  -- estimate
  UNION ALL SELECT 'furikake seasoning', 400, 20, 35, 20, 0.4  -- estimate
  UNION ALL SELECT 'fusilli pasta', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'gammon joint', 138, 17.5, 0.5, 7.5, 1  -- estimate
  UNION ALL SELECT 'garam masala', 325, 14.29, 2.63, 14.01, 0.5  -- USDA 02015
  UNION ALL SELECT 'garlic', 149, 6.36, 30.96, 0.5, 1  -- USDA 11215
  UNION ALL SELECT 'garlic powder', 331, 16.55, 63.73, 0.73, 0.55  -- USDA 02020
  UNION ALL SELECT 'ghee', 876, 0.28, 0, 99.48, 0.91  -- USDA 01003
  UNION ALL SELECT 'gherkins', 12, 0.5, 1.41, 0.3, 1  -- USDA 11937
  UNION ALL SELECT 'gigantes beans', 79, 4.93, 10.11, 0.17, 1  -- USDA 16073
  UNION ALL SELECT 'ginger', 80, 1.82, 15.77, 0.75, 0.6  -- USDA 11216
  UNION ALL SELECT 'ginger & garlic paste', 90, 3, 14, 2, 1.1  -- estimate
  UNION ALL SELECT 'gochugaru', 282, 14.14, 19.09, 12.89, 0.4  -- USDA 02028
  UNION ALL SELECT 'gochujang paste', 200, 5, 42, 1.5, 1.2  -- estimate
  UNION ALL SELECT 'golden syrup', 325, 0.3, 79, 0, 1.4  -- estimate
  UNION ALL SELECT 'gram flour', 387, 22.39, 47.02, 6.69, 0.55  -- USDA 16157
  UNION ALL SELECT 'granulated sugar', 387, 0, 99.98, 0, 0.85  -- USDA 19335
  UNION ALL SELECT 'green beans', 31, 1.83, 4.27, 0.22, 1  -- USDA 11052
  UNION ALL SELECT 'green chilli', 40, 2, 7.96, 0.2, 1  -- USDA 11670
  UNION ALL SELECT 'green olive', 145, 1.03, 0.54, 15.32, 1  -- USDA 09195
  UNION ALL SELECT 'green onion', 32, 1.83, 4.74, 0.19, 1  -- USDA 11291
  UNION ALL SELECT 'green pepper', 16.4, 0.71, 2.41, 0.14, 1  -- USDA 11333, 18% waste
  UNION ALL SELECT 'ground almonds', 590, 21.4, 8.77, 52.52, 0.45  -- USDA 12062
  UNION ALL SELECT 'ground cinnamon', 247, 3.99, 27.49, 1.24, 0.5  -- USDA 02010
) v ON v.name = i.name;

INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id,
  v.calories * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.protein * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.carbs * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.fat * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END
FROM `ingredient` i
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'ground coriander' AS name, 298 AS calories, 12.37 AS protein, 13.09 AS carbs, 17.77 AS fat, 0.5 AS density  -- USDA 02013
  UNION ALL SELECT 'ground cumin', 375, 17.81, 33.74, 22.27, 0.5  -- USDA 02014
  UNION ALL SELECT 'ground flaxseed', 534, 18.29, 1.58, 42.16, 0.5  -- USDA 12220
  UNION ALL SELECT 'ground star anise', 337, 17.6, 35.42, 15.9, 0.5  -- USDA 02002
  UNION ALL SELECT 'gruyere cheese', 413, 29.81, 0.36, 32.34, 0.4  -- USDA 01023
  UNION ALL SELECT 'guacamole', 180, 1.9, 3, 17, 1  -- estimate
  UNION ALL SELECT 'guajillo chilli', 318, 12.01, 29.43, 17.27, 1  -- USDA 02031
  UNION ALL SELECT 'guindilla pepper', 29, 0.91, 3.7, 0.37, 1  -- USDA 11979
  UNION ALL SELECT 'haricot beans', 113, 7.53, 15.35, 0.43, 1  -- USDA 16039
  UNION ALL SELECT 'harissa paste', 120, 3, 9, 7, 1  -- estimate
  UNION ALL SELECT 'hash browns', 82, 2.06, 16.32, 0.62, 1  -- USDA 11390
  UNION ALL SELECT 'heavy cream', 340, 2.84, 2.74, 36.08, 1  -- USDA 01053
  UNION ALL SELECT 'hispi cabbage', 25, 1.28, 3.3, 0.1, 1  -- USDA 11109
  UNION ALL SELECT 'hoisin sauce', 220, 3.31, 41.28, 3.39, 1.15  -- USDA 06175
  UNION ALL SELECT 'honey', 304, 0.3, 82.2, 0, 1.4  -- USDA 19296
  UNION ALL SELECT 'hot water crust pastry', 400, 6.5, 42, 23, 1  -- estimate
  UNION ALL SELECT 'iberico ham or serrano ham', 240, 31, 0.5, 13, 1  -- estimate
  UNION ALL SELECT 'icing sugar', 389, 0, 99.77, 0, 0.55  -- USDA 19336
  UNION ALL SELECT 'instant yeast', 325, 40.44, 14.32, 7.61, 0.65  -- USDA 18375
  UNION ALL SELECT 'italian mixed herbs', 265, 9, 26.42, 4.28, 0.2  -- USDA 02027
  UNION ALL SELECT 'italian pork sausages', 346, 14.25, 0.65, 31.33, 1  -- USDA 07036
  UNION ALL SELECT 'italian spiced sausages', 346, 14.25, 0.65, 31.33, 1  -- USDA 07036
  UNION ALL SELECT 'jaggery or date palm sugar', 380, 0.12, 98.09, 0, 0.8  -- USDA 19334
  UNION ALL SELECT 'jalapeno', 29, 0.91, 3.7, 0.37, 1  -- USDA 11979
  UNION ALL SELECT 'jerk marinade', 120, 1, 20, 4, 1.1  -- estimate
  UNION ALL SELECT 'jerk seasoning', 270, 8, 45, 5, 0.5  -- estimate
  UNION ALL SELECT 'kabab masala', 325, 14.29, 2.63, 14.01, 0.5  -- USDA 02015
  UNION ALL SELECT 'kaffir lime leaves', 70, 2, 10, 1, 1  -- estimate
  UNION ALL SELECT 'kashmiri chilli powder', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'kasuri methi', 300, 22, 30, 5, 0.1  -- estimate
  UNION ALL SELECT 'ketchup', 101, 1.04, 27.1, 0.1, 1.1  -- USDA 11935
  UNION ALL SELECT 'kidney beans', 84, 5.22, 10.2, 0.6, 1  -- USDA 16029
  UNION ALL SELECT 'king prawns', 85, 20.1, 0, 0.51, 1  -- USDA 15270
  UNION ALL SELECT 'kiwi', 46.36, 0.87, 8.86, 0.4, 1  -- USDA 09148, 24% waste
  UNION ALL SELECT 'korma paste', 250, 3.5, 12, 20, 1.1  -- estimate
  UNION ALL SELECT 'lager', 43, 0.46, 3.55, 0, 1  -- USDA 14003
  UNION ALL SELECT 'laksa spice paste', 200, 3.5, 12, 15, 1.1  -- estimate
  UNION ALL SELECT 'lamb chop', 238.4, 12.32, 0.18, 20.95, 1  -- USDA 17076, 20% waste
  UNION ALL SELECT 'lamb meatballs', 282, 16.56, 0, 23.41, 1  -- USDA 17224
  UNION ALL SELECT 'lamb mince', 282, 16.56, 0, 23.41, 1  -- USDA 17224
  UNION ALL SELECT 'lamb rack', 208.37, 10.63, 0, 18.09, 1  -- USDA 17262, 33% waste
  UNION ALL SELECT 'lamb shoulder', 204, 12.12, 0.18, 17.17, 1  -- USDA 17084, 25% waste
  UNION ALL SELECT 'lamb stock', 13, 1.97, 1.2, 0.09, 1  -- USDA 06170
  UNION ALL SELECT 'lasagne sheets', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'lean beef mince', 176, 20, 0, 10, 1  -- USDA 23562
  UNION ALL SELECT 'leek', 48.8, 1.2, 9.88, 0.24, 1  -- USDA 11246, 20% waste
  UNION ALL SELECT 'lemon', 15.37, 0.58, 3.46, 0.16, 1  -- USDA 09150, 47% waste
  UNION ALL SELECT 'lemon juice', 22, 0.35, 6.6, 0.24, 1.02  -- USDA 09152
  UNION ALL SELECT 'lemongrass', 64.35, 1.18, 16.45, 0.32, 1  -- USDA 11972, 35% waste
  UNION ALL SELECT 'lentil', 352, 24.63, 52.65, 1.06, 1  -- USDA 16069
  UNION ALL SELECT 'lettuce', 14, 0.9, 1.77, 0.14, 1  -- USDA 11252
  UNION ALL SELECT 'light soft brown sugar', 380, 0.12, 98.09, 0, 0.8  -- USDA 19334
  UNION ALL SELECT 'lime', 25.2, 0.59, 6.5, 0.17, 1  -- USDA 09159, 16% waste
  UNION ALL SELECT 'lime juice', 25, 0.42, 8.02, 0.07, 1.02  -- USDA 09160
  UNION ALL SELECT 'linguine', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'liquid smoke', 0, 0, 0, 0, 1  -- nothing to count
  UNION ALL SELECT 'long-grain rice', 365, 7.13, 78.65, 0.66, 1  -- USDA 20044
  UNION ALL SELECT 'mango', 42.6, 0.58, 9.5, 0.27, 1  -- USDA 09176, 29% waste
  UNION ALL SELECT 'mango powder (amchur)', 320, 3, 72, 1, 0.5  -- estimate
  UNION ALL SELECT 'maple syrup', 260, 0.04, 67.04, 0.06, 1.32  -- USDA 19353
  UNION ALL SELECT 'margarine', 630, 0.3, 0.7, 70, 0.95  -- estimate
  UNION ALL SELECT 'marmite', 185, 23.88, 13.92, 0.9, 1.2  -- USDA 43406
  UNION ALL SELECT 'mascarpone', 400, 4, 4, 41, 1  -- estimate
  UNION ALL SELECT 'massaman curry paste', 170, 3.5, 18, 8, 1.1  -- estimate
  UNION ALL SELECT 'mayonnaise', 680, 0.96, 0.57, 74.85, 0.94  -- USDA 04025
  UNION ALL SELECT 'milk', 50, 3.3, 4.8, 1.98, 1.03  -- USDA 01079
  UNION ALL SELECT 'mint', 44, 3.29, 1.61, 0.73, 0.27  -- USDA 02065
  UNION ALL SELECT 'mirin', 240, 0.2, 45, 0, 1.15  -- estimate
  UNION ALL SELECT 'mixed berries', 43, 1, 8, 0.4, 1  -- estimate
  UNION ALL SELECT 'mixed herbs', 265, 9, 26.42, 4.28, 0.2  -- USDA 02027
  UNION ALL SELECT 'mixed seeds', 584, 20.78, 11.4, 51.46, 0.55  -- USDA 12036
  UNION ALL SELECT 'mixed wild and chestnut mushroom', 22, 2.5, 3.7, 0.1, 1  -- USDA 11266
  UNION ALL SELECT 'monterey jack', 373, 24.48, 0.68, 30.28, 0.4  -- USDA 01025
  UNION ALL SELECT 'morcilla', 379, 14.6, 1.29, 34.5, 1  -- USDA 07005
  UNION ALL SELECT 'mozzarella', 300, 22.17, 2.19, 22.35, 1  -- USDA 01026
  UNION ALL SELECT 'muscovado sugar', 380, 0.12, 98.09, 0, 0.8  -- USDA 19334
  UNION ALL SELECT 'mushrooms', 22, 3.09, 2.26, 0.34, 1  -- USDA 11260
  UNION ALL SELECT 'mustard oil', 884, 0, 0, 100, 0.92  -- USDA 04583
  UNION ALL SELECT 'mustard seeds', 508, 26.08, 15.89, 36.24, 0.6  -- USDA 02024
  UNION ALL SELECT 'natural yoghurt', 61, 3.47, 4.66, 3.25, 1.03  -- USDA 01116
  UNION ALL SELECT 'nduja', 500, 11, 2, 50, 1  -- estimate
  UNION ALL SELECT 'new potato', 77, 2.05, 15.39, 0.09, 1  -- USDA 11352
  UNION ALL SELECT 'noodles', 384, 14.16, 67.97, 4.44, 1  -- USDA 20109
  UNION ALL SELECT 'nutmeg', 525, 5.84, 28.49, 36.31, 0.5  -- USDA 02025
  UNION ALL SELECT 'oats', 379, 13.15, 57.6, 6.52, 0.4  -- USDA 08120
  UNION ALL SELECT 'oil', 884, 0, 0, 100, 0.92  -- USDA 04582
  UNION ALL SELECT 'okra', 33, 1.93, 4.25, 0.19, 1  -- USDA 11278
  UNION ALL SELECT 'olive', 115, 0.84, 3.06, 10.68, 1  -- USDA 09193
  UNION ALL SELECT 'olive oil', 884, 0, 0, 100, 0.92  -- USDA 04053
  UNION ALL SELECT 'onion', 40, 1.1, 7.64, 0.1, 1  -- USDA 11282
) v ON v.name = i.name;

INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id,
  v.calories * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.protein * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.carbs * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.fat * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END
FROM `ingredient` i
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'onion paste' AS name, 70 AS calories, 1.5 AS protein, 10 AS carbs, 3 AS fat, 1 AS density  -- estimate
  UNION ALL SELECT 'onion powder', 341, 10.41, 63.92, 1.04, 0.55  -- USDA 02026
  UNION ALL SELECT 'onion seeds', 375, 17.81, 33.74, 22.27, 0.5  -- USDA 02014
  UNION ALL SELECT 'oo flour', 364, 10.33, 73.61, 0.98, 0.53  -- USDA 20481
  UNION ALL SELECT 'orange', 34.31, 0.69, 6.83, 0.09, 1  -- USDA 09200, 27% waste
  UNION ALL SELECT 'orange juice', 45, 0.7, 10.2, 0.2, 1.04  -- USDA 09206
  UNION ALL SELECT 'orange pepper', 25.42, 0.81, 3.22, 0.25, 1  -- USDA 11821, 18% waste
  UNION ALL SELECT 'orange zest', 97, 1.5, 14.4, 0.2, 0.4  -- USDA 09216
  UNION ALL SELECT 'oregano', 265, 9, 26.42, 4.28, 0.2  -- USDA 02027
  UNION ALL SELECT 'oyster sauce', 51, 1.35, 10.62, 0.25, 1.2  -- USDA 06176
  UNION ALL SELECT 'paella rice', 358, 6.5, 79.15, 0.52, 1  -- USDA 20452
  UNION ALL SELECT 'pak choi', 13, 1.5, 1.18, 0.2, 1  -- USDA 11116
  UNION ALL SELECT 'pancetta', 417, 12.62, 1.28, 39.69, 1  -- USDA 10123
  UNION ALL SELECT 'panch phoran', 345, 15.8, 12.49, 14.87, 0.5  -- USDA 02018
  UNION ALL SELECT 'paneer', 321, 20, 2, 26, 1  -- estimate
  UNION ALL SELECT 'paprika', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'parmesan', 392, 35.75, 3.22, 25.83, 0.4  -- USDA 01033
  UNION ALL SELECT 'parsley', 36, 2.97, 3.03, 0.79, 0.27  -- USDA 11297
  UNION ALL SELECT 'parsnip', 63.75, 1.02, 11.13, 0.26, 1  -- USDA 11298, 15% waste
  UNION ALL SELECT 'passata', 24, 1.2, 3.81, 0.3, 1.03  -- USDA 11549
  UNION ALL SELECT 'passion fruit', 50.44, 1.14, 6.75, 0.36, 1  -- USDA 09231, 48% waste
  UNION ALL SELECT 'peanut butter', 598, 22.21, 17.31, 51.36, 1  -- USDA 16098
  UNION ALL SELECT 'pear', 51.3, 0.32, 10.92, 0.13, 1  -- USDA 09252, 10% waste
  UNION ALL SELECT 'pearl barley', 352, 9.91, 62.12, 1.16, 1  -- USDA 20005
  UNION ALL SELECT 'peas', 77, 5.22, 9.12, 0.4, 1  -- USDA 11312
  UNION ALL SELECT 'pecan', 691, 9.17, 4.26, 71.97, 1  -- USDA 12142
  UNION ALL SELECT 'peeled shrimp', 85, 20.1, 0, 0.51, 1  -- USDA 15270
  UNION ALL SELECT 'peppercorns', 251, 10.39, 38.65, 3.26, 0.5  -- USDA 02030
  UNION ALL SELECT 'pepperoni', 504, 19.25, 1.18, 46.28, 1  -- USDA 07057
  UNION ALL SELECT 'pesto', 426, 5, 4.44, 42.42, 1  -- USDA 06627
  UNION ALL SELECT 'pickle brine', 0, 0, 0, 0, 1  -- nothing to count
  UNION ALL SELECT 'pimentón de la vera dulce', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'pimentón picante', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'pine nuts', 673, 13.69, 9.38, 68.37, 0.55  -- USDA 12147
  UNION ALL SELECT 'pineapple juice', 53, 0.36, 12.67, 0.12, 1.05  -- USDA 09273
  UNION ALL SELECT 'pistachio kernels', 560, 20.16, 16.57, 45.32, 1  -- USDA 12151
  UNION ALL SELECT 'plain flour', 364, 10.33, 73.61, 0.98, 0.53  -- USDA 20481
  UNION ALL SELECT 'plant milk', 45, 1, 6, 1.5, 1.03  -- estimate
  UNION ALL SELECT 'plum tomato', 18, 0.88, 2.69, 0.2, 1  -- USDA 11529
  UNION ALL SELECT 'pomegranate seeds', 83, 1.67, 14.7, 1.17, 0.6  -- USDA 09286
  UNION ALL SELECT 'pork', 155, 21.55, 0, 6.94, 1  -- USDA 10062
  UNION ALL SELECT 'pork belly', 258, 19.1, 0, 20.2, 1  -- estimate
  UNION ALL SELECT 'pork chop', 127.5, 15.53, 0, 6.77, 1  -- USDA 10036, 25% waste
  UNION ALL SELECT 'pork fillet', 120, 20.65, 0, 3.53, 1  -- USDA 10218
  UNION ALL SELECT 'pork mince', 263, 16.88, 0, 21.19, 1  -- USDA 10219
  UNION ALL SELECT 'pork ribs', 193.9, 10.83, 0, 16.38, 1  -- USDA 10088, 30% waste
  UNION ALL SELECT 'pork stock', 13, 1.97, 1.2, 0.09, 1  -- USDA 06170
  UNION ALL SELECT 'portobello mushrooms', 22, 2.11, 2.57, 0.35, 1  -- USDA 11265
  UNION ALL SELECT 'potato', 77, 2.05, 15.39, 0.09, 1  -- USDA 11352
  UNION ALL SELECT 'prawns', 85, 20.1, 0, 0.51, 1  -- USDA 15270
  UNION ALL SELECT 'puff pastry', 400, 5.5, 37, 25, 1  -- estimate
  UNION ALL SELECT 'pumpkin', 18.2, 0.7, 4.2, 0.07, 1  -- USDA 11422, 30% waste
  UNION ALL SELECT 'pumpkin seeds', 559, 30.23, 4.71, 49.05, 0.55  -- USDA 12014
  UNION ALL SELECT 'puy lentils', 352, 24.63, 52.65, 1.06, 1  -- USDA 16069
  UNION ALL SELECT 'quince paste', 280, 0.3, 68, 0.1, 1  -- estimate
  UNION ALL SELECT 'rack of ribs', 193.9, 10.83, 0, 16.38, 1  -- USDA 10088, 30% waste
  UNION ALL SELECT 'radish', 16, 0.68, 1.8, 0.1, 1  -- USDA 11429
  UNION ALL SELECT 'raisins', 299, 3.07, 75.48, 0.46, 0.6  -- USDA 09298
  UNION ALL SELECT 'red chilli', 40, 1.87, 7.31, 0.44, 1  -- USDA 11819
  UNION ALL SELECT 'red onion', 40, 1.1, 7.64, 0.1, 1  -- USDA 11282
  UNION ALL SELECT 'red pepper', 25.42, 0.81, 3.22, 0.25, 1  -- USDA 11821, 18% waste
  UNION ALL SELECT 'red wine', 85, 0.07, 2.61, 0, 0.99  -- USDA 14096
  UNION ALL SELECT 'rice vinegar', 18, 0, 0.04, 0, 1  -- USDA 02053
  UNION ALL SELECT 'rice wine vinegar', 18, 0, 0.04, 0, 1  -- USDA 02053
  UNION ALL SELECT 'rigatoni', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'roasted peanuts', 587, 24.35, 12.86, 49.66, 1  -- USDA 16390
  UNION ALL SELECT 'rolled oats', 379, 13.15, 57.6, 6.52, 0.4  -- USDA 08120
  UNION ALL SELECT 'romaine lettuce', 17, 1.23, 1.19, 0.3, 1  -- USDA 11251
  UNION ALL SELECT 'rosemary', 131, 3.31, 6.6, 5.86, 0.2  -- USDA 02063
  UNION ALL SELECT 'round gow gee wrappers', 291, 9.8, 56.1, 1.5, 1  -- USDA 18368
  UNION ALL SELECT 'saffron', 310, 11.43, 61.47, 5.85, 0.2  -- USDA 02037
  UNION ALL SELECT 'sage', 315, 10.63, 20.43, 12.75, 0.2  -- USDA 02038
  UNION ALL SELECT 'salad', 15, 1.36, 1.57, 0.15, 1  -- USDA 11253
  UNION ALL SELECT 'salad dressing', 290, 0.5, 7, 29, 1  -- estimate
  UNION ALL SELECT 'salmon', 208, 20.42, 0, 13.42, 1  -- USDA 15236
  UNION ALL SELECT 'salsa', 29, 1.52, 4.74, 0.17, 1.05  -- USDA 06164
  UNION ALL SELECT 'salt', 0, 0, 0, 0, 1.2  -- nothing to count
  UNION ALL SELECT 'sausage', 288, 15.39, 0.93, 24.8, 1  -- USDA 07063
  UNION ALL SELECT 'sausage meat', 288, 15.39, 0.93, 24.8, 1  -- USDA 07063
  UNION ALL SELECT 'savoy cabbage', 27, 2, 3, 0.1, 1  -- USDA 11114
  UNION ALL SELECT 'scotch bonnet pepper', 40, 1.87, 7.31, 0.44, 1  -- USDA 11819
  UNION ALL SELECT 'sea salt', 0, 0, 0, 0, 1.2  -- nothing to count
  UNION ALL SELECT 'seabass fillets', 97, 18.43, 0, 2, 1  -- USDA 15091
  UNION ALL SELECT 'self raising flour', 354, 9.89, 71.52, 0.97, 0.53  -- USDA 20082
  UNION ALL SELECT 'sesame oil', 884, 0, 0, 100, 0.92  -- USDA 04058
  UNION ALL SELECT 'sesame seeds', 573, 17.73, 11.65, 49.67, 0.6  -- USDA 12023
  UNION ALL SELECT 'shallot', 72, 2.5, 13.6, 0.1, 1  -- USDA 11677
  UNION ALL SELECT 'shaoxing wine', 134, 0.5, 5, 0, 1  -- USDA 43479
  UNION ALL SELECT 'shiitake mushrooms', 34, 2.24, 4.29, 0.49, 1  -- USDA 11238
  UNION ALL SELECT 'short rib', 283.24, 10.51, 0, 26.45, 1  -- USDA 13147, 27% waste
) v ON v.name = i.name;

INSERT INTO `ingredient_macros` (ingredient_id, calories, protein, carbs, fat)
SELECT i.id,
  v.calories * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.protein * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.carbs * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END,
  v.fat * CASE WHEN base.name = 'millilitre' THEN v.density ELSE 1 END
FROM `ingredient` i
LEFT JOIN `unit` base ON base.id = i.base_unit_id
JOIN (
  SELECT 'shortcrust pastry' AS name, 450 AS calories, 6 AS protein, 44 AS carbs, 28 AS fat, 1 AS density  -- estimate
  UNION ALL SELECT 'single cream', 191, 2.96, 2.82, 19.1, 1  -- USDA 01050
  UNION ALL SELECT 'sirloin steak', 214, 19.92, 0, 14.28, 1  -- USDA 13931
  UNION ALL SELECT 'sliced almonds', 579, 21.15, 9.05, 49.93, 0.4  -- USDA 12061
  UNION ALL SELECT 'slivered almonds', 579, 21.15, 9.05, 49.93, 0.45  -- USDA 12061
  UNION ALL SELECT 'smarties tubes', 470, 4, 70, 18, 1  -- estimate
  UNION ALL SELECT 'smoked paprika', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'sour cream', 198, 2.44, 4.63, 19.35, 1  -- USDA 01056
  UNION ALL SELECT 'soy sauce', 53, 8.14, 4.13, 0.57, 1.15  -- USDA 16123
  UNION ALL SELECT 'spaghetti', 371, 13.04, 71.47, 1.51, 1  -- USDA 20120
  UNION ALL SELECT 'spanish black pudding', 379, 14.6, 1.29, 34.5, 1  -- USDA 07005
  UNION ALL SELECT 'spanish onion', 40, 1.1, 7.64, 0.1, 1  -- USDA 11282
  UNION ALL SELECT 'spinach', 23, 2.86, 1.43, 0.39, 1  -- USDA 11457
  UNION ALL SELECT 'spring greens', 32, 3.02, 1.42, 0.61, 1  -- USDA 11161
  UNION ALL SELECT 'spring onion', 32, 1.83, 4.74, 0.19, 1  -- USDA 11291
  UNION ALL SELECT 'spring roll wrappers', 291, 9.8, 56.1, 1.5, 1  -- USDA 18368
  UNION ALL SELECT 'squid', 92, 15.58, 3.08, 1.38, 1  -- USDA 15175
  UNION ALL SELECT 'sri lankan curry paste', 200, 3.5, 12, 15, 1.1  -- estimate
  UNION ALL SELECT 'sriracha sauce', 93, 1.93, 16.96, 0.93, 1.1  -- USDA 06631
  UNION ALL SELECT 'stewing steak', 128, 21.75, 0.16, 4.48, 1  -- USDA 23093
  UNION ALL SELECT 'sticky rice', 358, 6.5, 79.15, 0.52, 1  -- USDA 20452
  UNION ALL SELECT 'stock', 6, 0.23, 1.02, 0.07, 1  -- USDA 06615
  UNION ALL SELECT 'strawberries', 32, 0.67, 5.68, 0.3, 1  -- USDA 09316
  UNION ALL SELECT 'strawberry jam', 278, 0.37, 67.76, 0.07, 1.3  -- USDA 19297
  UNION ALL SELECT 'streaky bacon', 417, 12.62, 1.28, 39.69, 1  -- USDA 10123
  UNION ALL SELECT 'sugar', 387, 0, 99.98, 0, 0.85  -- USDA 19335
  UNION ALL SELECT 'sunflower seeds', 584, 20.78, 11.4, 51.46, 0.55  -- USDA 12036
  UNION ALL SELECT 'swede', 31.45, 0.92, 5.37, 0.14, 1  -- USDA 11435, 15% waste
  UNION ALL SELECT 'sweet paprika', 282, 14.14, 19.09, 12.89, 0.5  -- USDA 02028
  UNION ALL SELECT 'sweet potato', 86, 1.57, 17.12, 0.05, 1  -- USDA 11507
  UNION ALL SELECT 'sweetcorn', 67, 2.29, 12.34, 1.22, 1  -- USDA 11172
  UNION ALL SELECT 'swiss chard leaf', 19, 1.8, 2.14, 0.2, 1  -- USDA 11147
  UNION ALL SELECT 'szechuan pepper', 251, 10.39, 38.65, 3.26, 0.4  -- USDA 02030
  UNION ALL SELECT 'table salt', 0, 0, 0, 0, 1.2  -- nothing to count
  UNION ALL SELECT 'tamari sauce', 60, 10.51, 4.77, 0.1, 1.15  -- USDA 16124
  UNION ALL SELECT 'tarragon', 49, 3.4, 6.3, 1.1, 0.2  -- estimate
  UNION ALL SELECT 'tenderstem broccoli', 34, 2.82, 4.04, 0.37, 1  -- USDA 11090
  UNION ALL SELECT 'thai basil leaves', 23, 3.15, 1.05, 0.64, 0.2  -- USDA 02044
  UNION ALL SELECT 'thai green curry paste', 120, 2.5, 12, 6, 1.1  -- estimate
  UNION ALL SELECT 'thai red curry paste', 130, 2.5, 13, 7, 1.1  -- estimate
  UNION ALL SELECT 'thick rice noodles', 364, 5.95, 78.58, 0.56, 1  -- USDA 20133
  UNION ALL SELECT 'thin egg noodles', 384, 14.16, 67.97, 4.44, 1  -- USDA 20109
  UNION ALL SELECT 'thyme', 101, 5.56, 10.45, 1.68, 0.2  -- USDA 02049
  UNION ALL SELECT 'tiger prawn', 85, 20.1, 0, 0.51, 1  -- USDA 15270
  UNION ALL SELECT 'tomatillos', 32, 0.96, 3.94, 1.02, 1  -- USDA 11954
  UNION ALL SELECT 'tomato', 18, 0.88, 2.69, 0.2, 1  -- USDA 11529
  UNION ALL SELECT 'tomato paste', 82, 4.32, 14.81, 0.47, 1.1  -- USDA 11546
  UNION ALL SELECT 'tomato puree', 82, 4.32, 14.81, 0.47, 1.1  -- USDA 11546
  UNION ALL SELECT 'tomato soffrito', 85, 1.5, 7, 5.5, 1  -- estimate
  UNION ALL SELECT 'tortilla chips', 503, 7.79, 60.02, 23.36, 1  -- USDA 43364
  UNION ALL SELECT 'tortilla dough', 218, 5.7, 38.34, 2.85, 1  -- USDA 18363
  UNION ALL SELECT 'tortilla wraps', 306, 8.2, 45.88, 7.99, 1  -- USDA 18364
  UNION ALL SELECT 'tuna', 86, 19.44, 0, 0.96, 1  -- USDA 15121
  UNION ALL SELECT 'turmeric', 312, 9.68, 44.44, 3.25, 0.55  -- USDA 02043
  UNION ALL SELECT 'unsalted butter', 717, 0.85, 0.06, 81.11, 0.95  -- USDA 01145
  UNION ALL SELECT 'unsalted peanuts', 567, 25.8, 7.63, 49.24, 1  -- USDA 16087
  UNION ALL SELECT 'vanilla extract', 288, 0.06, 12.65, 0.06, 0.88  -- USDA 02050
  UNION ALL SELECT 'vegetable oil', 884, 0, 0, 100, 0.92  -- USDA 04582
  UNION ALL SELECT 'vegetable stock', 6, 0.23, 1.02, 0.07, 1  -- USDA 06615
  UNION ALL SELECT 'vinegar', 18, 0, 0.04, 0, 1  -- USDA 02053
  UNION ALL SELECT 'walnut halves', 654, 15.23, 7.01, 65.21, 1  -- USDA 12155
  UNION ALL SELECT 'water', 0, 0, 0, 0, 1  -- nothing to count
  UNION ALL SELECT 'water biscuits', 384, 7.14, 65.71, 7.14, 1  -- USDA 28327
  UNION ALL SELECT 'water crust pastry', 400, 6.5, 42, 23, 1  -- estimate
  UNION ALL SELECT 'watermelon', 15.6, 0.32, 3.72, 0.08, 1  -- USDA 09326, 48% waste
  UNION ALL SELECT 'white bean', 114, 7.26, 16.4, 0.29, 1  -- USDA 16051
  UNION ALL SELECT 'white bread', 266, 8.85, 46.72, 3.33, 1  -- USDA 18069
  UNION ALL SELECT 'white bread flour', 361, 11.98, 70.13, 1.66, 0.53  -- USDA 20083
  UNION ALL SELECT 'white miso', 198, 12.79, 19.97, 6.01, 1.15  -- USDA 16112
  UNION ALL SELECT 'white pepper', 296, 10.4, 42.41, 2.12, 0.5  -- USDA 02032
  UNION ALL SELECT 'white peppercorns', 296, 10.4, 42.41, 2.12, 0.5  -- USDA 02032
  UNION ALL SELECT 'white rice', 365, 7.13, 78.65, 0.66, 1  -- USDA 20044
  UNION ALL SELECT 'white rum', 231, 0, 0, 0, 0.95  -- USDA 14050
  UNION ALL SELECT 'white sesame seed', 573, 17.73, 11.65, 49.67, 0.6  -- USDA 12023
  UNION ALL SELECT 'white vinegar', 18, 0, 0.04, 0, 1  -- USDA 02053
  UNION ALL SELECT 'white wine', 82, 0.07, 2.6, 0, 0.99  -- USDA 14106
  UNION ALL SELECT 'white wine vinegar', 18, 0, 0.04, 0, 1  -- USDA 02053
  UNION ALL SELECT 'whole chicken', 146.2, 12.65, 0, 10.24, 1  -- USDA 05006, 32% waste
  UNION ALL SELECT 'wholemeal flour', 340, 13.21, 61.27, 2.5, 0.53  -- USDA 20080
  UNION ALL SELECT 'wholewheat couscous', 376, 12.76, 72.43, 0.64, 1  -- USDA 20028
  UNION ALL SELECT 'wholewheat noodles (soba noodles)', 336, 14.38, 74.62, 0.71, 1  -- USDA 20114
  UNION ALL SELECT 'wild mushroom', 38, 1.49, 3.06, 0.53, 1  -- USDA 11239
  UNION ALL SELECT 'worcestershire sauce', 78, 0, 19.46, 0, 1.1  -- USDA 06971
  UNION ALL SELECT 'yellow peppers', 22.14, 0.82, 4.44, 0.17, 1  -- USDA 11951, 18% waste
  UNION ALL SELECT 'yoghurt', 61, 3.47, 4.66, 3.25, 1.03  -- USDA 01116
) v ON v.name = i.name;

COMMIT;
