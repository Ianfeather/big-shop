-- Set `serves` on Ian's existing Recipes, which migration 048 gave the default, 2.
--
-- Estimates, from each Recipe's quantities and method: nobody recorded the real
-- numbers. Any that is wrong is an ordinary edit of the Recipe. Read from
-- prod-sync-1-20261224-215442.sql, 161 Recipes; those not listed here stay at 2.
--
-- Only account 1. Other Accounts' Recipes, copies of its Featured ones included,
-- are theirs to correct. `serves` = 2 leaves alone a row somebody has already
-- edited, and makes this safe to apply more than once.

UPDATE `recipe` SET `serves` = 1
WHERE `account_id` = 1 AND `serves` = 2 AND `id` IN (
  90129, 90130, 90132, 90135, 90136
);

UPDATE `recipe` SET `serves` = 3
WHERE `account_id` = 1 AND `serves` = 2 AND `id` IN (
  114
);

UPDATE `recipe` SET `serves` = 4
WHERE `account_id` = 1 AND `serves` = 2 AND `id` IN (
  1, 2, 3, 4, 8, 11, 12, 13, 14, 15, 17, 21, 25, 26, 33, 36, 38, 41, 44, 45,
  51, 58, 59, 60, 63, 64, 65, 66, 67, 68, 70, 83, 84, 87, 94, 99, 100, 101,
  107, 108, 109, 112, 113, 115, 90116, 90117, 90118, 150116, 240120, 300117,
  300118, 300119, 300120, 330117, 330118, 330119, 390116, 450116, 450118,
  510116, 510120, 570116, 720116, 780117, 810116, 840117, 870116, 870117,
  930116, 960116
);

UPDATE `recipe` SET `serves` = 6
WHERE `account_id` = 1 AND `serves` = 2 AND `id` IN (
  10, 19, 32, 34, 42, 61, 69, 98, 330116, 420116, 450117, 480117, 660116
);

UPDATE `recipe` SET `serves` = 8
WHERE `account_id` = 1 AND `serves` = 2 AND `id` IN (
  29, 49, 56, 89, 750117
);
