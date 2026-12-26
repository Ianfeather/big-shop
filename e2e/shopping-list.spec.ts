import type { Page, APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { createRecipe, deleteRecipeById, clearShoppingList, addRecipesToList, setShowPantryStaples } from './api';
import { API_HOST } from './env';

// Under DISABLE_AUTH every request resolves to the same dev Account, so the
// Shopping List is one singleton mutable resource shared across this whole
// file - these tests run serially, in a fixed order, deliberately carrying
// list state from one to the next (mirroring a real shopping trip), rather
// than each being independent. beforeAll/afterAll bracket the suite with a
// clear so it's correct regardless of what a previous run left behind.
test.describe.configure({ mode: 'serial' });

test.describe('shopping list', () => {
  const runId = Date.now();
  const ingredientName = `e2e ingredient ${runId}`;
  const extraName = `e2e extra ${runId}`;
  const recipeName = `E2E Shopping List Recipe ${runId}`;
  // A second recipe, kept selected throughout the "remove a recipe" test so
  // that one exercises the realistic, common case (removing one of several).
  // The zero-recipes-selected edge case (previously buggy - see follow-ups.md
  // #14) gets its own dedicated test below, run first while the list is empty.
  const keepAliveIngredientName = `e2e keep-alive ingredient ${runId}`;
  const keepAliveRecipeName = `E2E Shopping List Keep-alive Recipe ${runId}`;
  const soloIngredientName = `e2e solo ingredient ${runId}`;
  const soloRecipeName = `E2E Shopping List Solo Recipe ${runId}`;
  let recipeId: number;
  let keepAliveRecipeId: number;
  let soloRecipeId: number;

  test.beforeAll(async ({ request }) => {
    await clearShoppingList(request);
    recipeId = await createRecipe(request, {
      name: recipeName,
      ingredients: [{ name: ingredientName, quantity: '200', unit: 'gram' }],
    });
    keepAliveRecipeId = await createRecipe(request, {
      name: keepAliveRecipeName,
      ingredients: [{ name: keepAliveIngredientName, quantity: '1', unit: 'unit' }],
    });
    soloRecipeId = await createRecipe(request, {
      name: soloRecipeName,
      ingredients: [{ name: soloIngredientName, quantity: '1', unit: 'unit' }],
    });
  });

  test.afterAll(async ({ request }) => {
    await clearShoppingList(request);
    await deleteRecipeById(request, recipeId);
    await deleteRecipeById(request, keepAliveRecipeId);
    await deleteRecipeById(request, soloRecipeId);
  });

  // Regression: `getListState` in pages/list.tsx gated hydration on the stored
  // list having at least one Recipe on it, so an Extra Item added with nothing
  // selected was written server-side, returned by the next GET, and then thrown
  // away by the client - it vanished on reload.
  //
  // Runs first, and clears up after itself, because the whole point is an
  // Extras-only list: every other test in this serial file leaves Recipes on
  // the list, which is exactly the state that hid the bug.
  test('an extra item added with no recipe selected survives a reload', async ({ page, request }) => {
    const soloExtraName = `e2e solo extra ${runId}`;
    await page.goto('/list');
    await page.getByPlaceholder('beer, snacks...').fill(soloExtraName);
    // The row appears before the request is answered, and a reload would cancel it.
    const saved = page.waitForResponse((r) => r.url().endsWith('/shopping-list/extra') && r.ok());
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('checkbox', { name: soloExtraName })).toBeVisible();
    await saved;

    await page.reload();
    await expect(page.getByRole('checkbox', { name: soloExtraName })).toBeVisible();

    await clearShoppingList(request);
  });

  test('regulars outlive the list, and go back on it one at a time or together', async ({ page, request }) => {
    const [cereal, bags] = [`e2e cereal ${runId}`, `e2e bin bags ${runId}`];
    await page.goto('/list');
    const regulars = page.getByRole('region', { name: 'Your regulars' });
    const regular = (name: string) => regulars.getByRole('checkbox', { name });
    const onList = async () => Object.keys((await (await request.get(`${API_HOST}/shopping-list`)).json()).extras ?? {}).sort();

    await page.getByRole('checkbox', { name: 'I buy this regularly' }).check();
    for (const name of [cereal, bags]) {
      await page.getByPlaceholder('beer, snacks...').fill(name);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(regular(name)).toBeChecked();
    }
    await expect.poll(onList).toEqual([bags, cereal]);

    await page.getByRole('button', { name: 'Clear list and start over' }).click();
    await page.getByRole('button', { name: 'You sure? Click to confirm' }).click();
    await expect.poll(onList).toEqual([]);
    await page.reload();
    await expect(regular(cereal)).not.toBeChecked();

    await regular(cereal).click();
    await expect.poll(onList).toEqual([cereal]);
    await regular(cereal).click();
    await expect.poll(onList).toEqual([]);

    await regulars.getByRole('button', { name: 'Put them all on the list' }).click();
    await expect(regular(bags)).toBeChecked();
    await expect.poll(onList).toEqual([bags, cereal]);

    await regulars.getByRole('button', { name: 'Edit your regulars' }).click();
    for (const name of [cereal, bags]) {
      await regulars.getByRole('button', { name: `Remove ${name} from your regulars` }).click();
    }
    await expect(regulars).toHaveCount(0);
    // Forgetting a regular leaves this shop's copy alone.
    expect(await onList()).toEqual([bags, cereal]);
    await clearShoppingList(request);
  });

  // A recompute answers with the Extra Items as they were when it was read.
  test('an extra added while the list is recomputing stays on it', async ({ page, request }) => {
    const late = `e2e late extra ${runId}`;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/shopping-list', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    await page.goto('/list');
    await expect(page.getByText('Your shopping list is empty')).toBeVisible();
    await page.getByRole('checkbox', { name: soloRecipeName }).click({ force: true });
    await page.getByPlaceholder('beer, snacks...').fill(late);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: late })).toBeVisible();
    release();
    await expect(page.getByRole('checkbox', { name: soloIngredientName })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: late })).toBeVisible();
    await clearShoppingList(request);
  });

  test('deselecting your only selected recipe clears its ingredients', async ({ page }) => {
    await page.goto('/list');
    await page.getByRole('checkbox', { name: soloRecipeName }).click({ force: true });
    await expect(page.getByRole('checkbox', { name: soloIngredientName })).toBeVisible();

    await page.getByRole('checkbox', { name: soloRecipeName }).click({ force: true });
    await expect(page.getByRole('checkbox', { name: soloIngredientName })).toHaveCount(0);
  });

  // Dave writes to the list on the server while this page is open behind him. A
  // page still holding the old selection would delete what he added on the next
  // tick, because every tick replaces the whole set of Recipes.
  test('a recipe Dave adds appears on the open list, and the next tick keeps it', async ({ page, request }) => {
    await page.route('**/api/dave/chat', async (route) => {
      await addRecipesToList(request, [recipeId]);
      await route.fulfill({ json: { message: { role: 'assistant', content: 'Added it.' } } });
    });
    await page.goto('/list');
    await page.getByRole('button', { name: 'Chat with Dave' }).click();
    await page.getByRole('textbox', { name: 'Message Dave' }).fill('Add that one');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Added it.')).toBeVisible();
    await page.getByRole('button', { name: 'Close chat' }).click();

    const fromDave = page.getByRole('checkbox', { name: ingredientName });
    await expect(fromDave).toBeVisible();

    await page.getByRole('checkbox', { name: soloRecipeName }).click({ force: true });
    await expect(page.getByRole('checkbox', { name: soloIngredientName })).toBeVisible();
    await expect(fromDave).toBeVisible();

    await clearShoppingList(request);
  });

  // Only the model is stubbed: "Add to list" and "Undo" go through the real tools
  // and API.
  test('a plan Dave proposes can be swapped, added to the list and undone', async ({ page, request }) => {
    const option = (id: number, name: string) => ({ id: String(id), name, serves: 2 });
    await page.route('**/api/dave/chat', (route) => route.fulfill({ json: { message: {
      role: 'assistant',
      content: 'Two dinners.',
      plan: { meals: [
        { day: 'Fri', chosen: 0, options: [option(soloRecipeId, soloRecipeName), option(recipeId, recipeName)] },
        { day: 'Sat', people: 6, chosen: 0, options: [option(keepAliveRecipeId, keepAliveRecipeName)] },
      ] },
    } } }));
    await page.goto('/list');
    await page.getByRole('button', { name: 'Chat with Dave' }).click();
    await page.getByRole('textbox', { name: 'Message Dave' }).fill('Plan two dinners');
    await page.keyboard.press('Enter');

    const plan = page.getByRole('region', { name: 'Meal plan' });
    await expect(plan.getByRole('listitem')).toHaveText([/Fri.*Solo Recipe.*for 2/, /Sat.*Keep-alive.*for 6/]);
    await plan.getByRole('button', { name: `Swap ${soloRecipeName}` }).click();
    await expect(plan.getByText(recipeName)).toBeVisible();

    const onList = async () => (await (await request.get(`${API_HOST}/shopping-list`)).json()).people;
    expect(await onList()).toEqual({});
    await plan.getByRole('button', { name: 'Add to list' }).click();
    await expect(plan.getByText('On your shopping list')).toBeVisible();
    expect(await onList()).toEqual({ [recipeId]: 2, [keepAliveRecipeId]: 6 });

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText("I've undone that.")).toBeVisible();
    expect(await onList()).toEqual({});
    await expect(plan.getByRole('button', { name: 'Add to list' })).toBeEnabled();
  });

  test('add a recipe to the shopping list', async ({ page }) => {
    await page.goto('/list');
    // The recipe checkbox is deliberately `pointer-events: none` (visually
    // hidden, toggled via its wrapping <label>) - force lands the click on
    // the label underneath, which is how a sighted mouse user actually
    // interacts with it too.
    await page.getByRole('checkbox', { name: recipeName }).click({ force: true });
    await expect(page.getByRole('checkbox', { name: ingredientName })).toBeVisible();
  });

  test('add an extra ingredient', async ({ page }) => {
    await page.goto('/list');
    await page.getByPlaceholder('beer, snacks...').fill(extraName);
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('checkbox', { name: extraName })).toBeVisible();
  });

  test('mark an item as bought', async ({ page }) => {
    await page.goto('/list');
    const item = page.getByRole('checkbox', { name: ingredientName });
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('heading', { name: 'Already bought' })).toBeVisible();
  });

  test('un-mark a bought item', async ({ page }) => {
    await page.goto('/list');
    const item = page.getByRole('checkbox', { name: ingredientName });
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', 'false');
  });

  test('remove a recipe from the shopping list', async ({ page }) => {
    await page.goto('/list');
    // Keep a second recipe selected so the list isn't left empty by this
    // removal - see the keep-alive comment above.
    await page.getByRole('checkbox', { name: keepAliveRecipeName }).click({ force: true });
    await page.getByRole('checkbox', { name: recipeName }).click({ force: true });

    await expect(page.getByRole('checkbox', { name: ingredientName })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: keepAliveIngredientName })).toBeVisible();
  });

  // Regression: shopping_list_event has a foreign key to recipe, and
  // DeleteRecipe did not clear it - so any Recipe that had ever been added to a
  // list could not be deleted (follow-ups.md #24). It went unnoticed for months
  // because teardown ignored the response status; deleteRecipeById now asserts.
  test('a recipe that has been on the list can still be deleted', async ({ request }) => {
    const throwaway = `E2E Deletable ${runId}`;
    const id = await createRecipe(request, {
      name: throwaway,
      ingredients: [{ name: `e2e deletable ingredient ${runId}`, quantity: '1', unit: 'gram' }],
    });

    // Being on a list is what used to make this fail.
    await addRecipesToList(request, [id, recipeId]);
    await deleteRecipeById(request, id);
  });

  test('clear the list', async ({ page }) => {
    await page.goto('/list');
    // The extra ingredient added earlier is still on the list - the recipe
    // was removed above, but nothing has cleared extras yet.
    await expect(page.getByRole('checkbox', { name: extraName })).toBeVisible();

    await page.getByRole('button', { name: 'Clear list and start over' }).click();
    await page.getByRole('button', { name: 'You sure? Click to confirm' }).click();

    await expect(page.getByText('Your shopping list is empty')).toBeVisible();
  });
});

// This is the case Vitest can't reach: combining happens in the Go service
// against the real unit table, so only a round trip through the actual API
// proves the units were classified, loaded and converted correctly.
//
// A separate describe purely so it gets its own fixtures and lifecycle - not
// because it behaves differently from the suite above. Like that one it is
// serial and carries state deliberately: the recipe selection made by the
// first test is what the other two then assert against. Serial mode is
// inherited from the file-scope configure above (Playwright rejects assigning
// it twice in one scope), and `fullyParallel: true` in playwright.config.ts
// means losing it would silently break the two dependent tests.
test.describe('shopping list unit combining', () => {
  const runId = Date.now();
  const mergeable = `e2e mergeable ${runId}`;
  const unmergeable = `e2e unmergeable ${runId}`;
  const spoonsRecipeName = `E2E Spoons Recipe ${runId}`;
  const gramsRecipeName = `E2E Grams Recipe ${runId}`;
  let spoonsRecipeId: number;
  let gramsRecipeId: number;

  test.beforeAll(async ({ request }) => {
    await clearShoppingList(request);
    spoonsRecipeId = await createRecipe(request, {
      name: spoonsRecipeName,
      ingredients: [
        { name: mergeable, quantity: '2', unit: 'tablespoon' },
        { name: unmergeable, quantity: '1', unit: 'packet' },
      ],
    });
    gramsRecipeId = await createRecipe(request, {
      name: gramsRecipeName,
      ingredients: [
        { name: mergeable, quantity: '2', unit: 'teaspoon' },
        { name: unmergeable, quantity: '200', unit: 'gram' },
      ],
    });
  });

  test.afterAll(async ({ request }) => {
    await clearShoppingList(request);
    await deleteRecipeById(request, spoonsRecipeId);
    await deleteRecipeById(request, gramsRecipeId);
  });

  test('combines Absolute Units of the same kind into one amount', async ({ page }) => {
    await page.goto('/list');
    await page.getByRole('checkbox', { name: spoonsRecipeName }).click({ force: true });
    await page.getByRole('checkbox', { name: gramsRecipeName }).click({ force: true });

    // 2 tablespoon (30ml) + 2 teaspoon (10ml). Before unit-aware aggregation
    // these were summed to a bare "4" under whichever unit was seen first.
    await expect(page.getByRole('checkbox', { name: mergeable })).toContainText('40 millilitre');
  });

  test('keeps units it cannot convert as separate amounts on one line', async ({ page }) => {
    await page.goto('/list');

    // A packet's size depends on the ingredient, so there is no honest
    // conversion to grams yet - both amounts stay, on a single checkbox.
    const item = page.getByRole('checkbox', { name: unmergeable });
    await expect(item).toContainText('200 gram');
    await expect(item).toContainText('1 packet');
    await expect(page.getByRole('checkbox', { name: unmergeable })).toHaveCount(1);
  });

  test('marks every amount of an item bought from one click', async ({ page }) => {
    await page.goto('/list');
    await page.getByRole('checkbox', { name: unmergeable }).click();

    const bought = page.locator('h2', { hasText: 'Already bought' })
      .locator('..')
      .getByRole('checkbox', { name: unmergeable });
    await expect(bought).toHaveAttribute('aria-checked', 'true');
    await expect(bought).toContainText('200 gram');
    await expect(bought).toContainText('1 packet');
  });
});

// Phase 2/3: conversion via Unit Sizes, and Display Units.
//
// These depend on curated data seeded in docker/mysql-seed/dev-seed.sql - not
// on migrations, which run before any rows exist and so match nothing on a
// fresh database. Without that seed none of this is reachable and the tests
// below would pass just as happily with the whole feature deleted.
test.describe('shopping list unit sizes and display units', () => {
  const runId = Date.now();
  const countRecipe = `E2E Count Recipe ${runId}`;
  const weightRecipe = `E2E Weight Recipe ${runId}`;
  const tinRecipe = `E2E Tin Recipe ${runId}`;
  const spoonRecipe = `E2E Spoon Recipe ${runId}`;
  const pinchRecipe = `E2E Pinch Recipe ${runId}`;
  const stapleRecipe = `E2E Staple Recipe ${runId}`;
  let ids: number[] = [];

  test.beforeAll(async ({ request }) => {
    // Seeded in dev-seed.sql: Onion counts 150g and displays as a count;
    // Chopped Tomatoes has tin = 400g and displays as tins; Black Pepper has a
    // density of 0.5 g/ml.
    ids = [
      await createRecipe(request, { name: countRecipe, ingredients: [
        { name: 'Onion', quantity: '2', unit: '' },
        { name: 'Black Pepper', quantity: '1', unit: 'teaspoon' },
      ]}),
      await createRecipe(request, { name: weightRecipe, ingredients: [
        { name: 'Onion', quantity: '300', unit: 'gram' },
      ]}),
      await createRecipe(request, { name: tinRecipe, ingredients: [
        { name: 'Chopped Tomatoes', quantity: '1', unit: 'tin' },
        { name: 'Black Pepper', quantity: '1', unit: 'tablespoon' },
      ]}),
      await createRecipe(request, { name: spoonRecipe, ingredients: [
        { name: 'Chopped Tomatoes', quantity: '200', unit: 'gram' },
      ]}),
      await createRecipe(request, { name: pinchRecipe, ingredients: [
        { name: 'Black Pepper', quantity: '1', unit: 'gram' },
      ]}),
      // Olive Oil is flagged pantry_staple in dev-seed.sql; Chopped Tomatoes
      // is not, so one Recipe covers both sides of the split.
      await createRecipe(request, { name: stapleRecipe, ingredients: [
        { name: 'Olive Oil', quantity: '2', unit: 'tablespoon' },
        { name: 'Chopped Tomatoes', quantity: '1', unit: 'tin' },
      ]}),
    ];
  });

  test.afterAll(async ({ request }) => {
    await clearShoppingList(request);
    for (const id of ids) await deleteRecipeById(request, id);
  });

  // Each test starts from an empty list and selects exactly what it needs,
  // rather than inheriting the previous test's selection. Deselecting a recipe
  // straight after page load races hydration - until it finishes the page
  // thinks nothing is selected, so the click toggles the wrong way.
  async function selectOnly(page: Page, request: APIRequestContext, ...recipes: string[]) {
    await clearShoppingList(request);
    await page.goto('/list');
    for (const name of recipes) {
      await page.getByRole('checkbox', { name }).click({ force: true });
    }
  }

  test('a count and a weight combine once an average weight is known', async ({ page, request }) => {
    await selectOnly(page, request, countRecipe, weightRecipe);

    // 2 onions at 150g + 300g = 600g, shown as a count because that's how you
    // buy onions, with the weight kept alongside so the estimate is visible.
    const onion = page.getByRole('checkbox', { name: 'Onion' });
    await expect(onion).toContainText('4');
    await expect(onion).toContainText('600 gram');
  });

  test('a lone count is not converted just because a Unit Size exists', async ({ page, request }) => {
    await selectOnly(page, request, countRecipe);

    // Nothing to reconcile, so it stays a plain count - no conversion to grams
    // and no bracket at all.
    const onion = page.getByRole('checkbox', { name: 'Onion' });
    await expect(onion).toContainText('2');
    await expect(onion).not.toContainText('gram');
  });

  test('a weight is shown in tins, rounded up to a whole one', async ({ page, request }) => {
    await selectOnly(page, request, tinRecipe, spoonRecipe);

    // 1 tin (400g) + 200g = 600g. You can't buy 1.5 tins, so it rounds up.
    const tomatoes = page.getByRole('checkbox', { name: 'Chopped Tomatoes' });
    await expect(tomatoes).toContainText('2 tin');
    await expect(tomatoes).toContainText('600 gram');
  });

  test('a density merges spoons of a dry ingredient into a weight', async ({ page, request }) => {
    await selectOnly(page, request, countRecipe, tinRecipe);

    // 1 tsp (5ml) + 1 tbsp (15ml) at 0.5 g/ml = 10g. Both derive from the one
    // curated density rather than needing a Unit Size per spoon - then come
    // back out as spoons, since that's Black Pepper's Display Unit, with the
    // weight they were added up in kept alongside.
    const pepper = page.getByRole('checkbox', { name: 'Black Pepper' });
    await expect(pepper).toContainText('4 teaspoon');
    await expect(pepper).toContainText('10 gram');
  });

  // follow-ups.md #39: the list used to print the raw conversion, so a spice
  // could ask for "4.444444 teaspoon". Rounding is Go-side (the frontend has no
  // Unit Catalog to know a spoon from a tin), so only a run through the real API
  // shows what a shopper actually sees.
  test('a fractional spoon total is rounded to something you can measure', async ({ page, request }) => {
    await selectOnly(page, request, pinchRecipe);

    // 1g at 0.5 g/ml is 0.4 tsp. A quarter spoon is measurable and 0.4 isn't,
    // and it rounds up rather than to nearest so the cook is never left short.
    const pepper = page.getByRole('checkbox', { name: 'Black Pepper' });
    await expect(pepper).toContainText('0.5 teaspoon');
    await expect(pepper).not.toContainText('0.4');
  });

  // Pantry staples. Recipe Import used to drop salt/oil/sugar from a Recipe
  // outright when the amount looked like seasoning, which is indistinguishable
  // from a failed extraction - the cook sees a Recipe missing lines and cannot
  // tell "we decided you have this" from "we lost it". The Recipe now keeps
  // everything and the Shopping List groups it instead.
  //
  // Worth an e2e test rather than only the component one: the flag is set
  // server-side at read time from the ingredient catalog (MarkPantryStaples),
  // so nothing but a run through the real API proves it survives the trip.
  test('a pantry staple is grouped rather than dropped, and opens on request', async ({ page, request }) => {
    // Collapsed to start with, whatever a previous test left on the User.
    await setShowPantryStaples(request, false);
    await selectOnly(page, request, stapleRecipe);

    // Out of the main list, but its existence is stated, with a count.
    const toggle = page.getByRole('button', { name: /pantry staples/i });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('checkbox', { name: 'Olive Oil' })).toBeHidden();
    // The non-staple from the same Recipe is unaffected.
    await expect(page.getByRole('checkbox', { name: 'Chopped Tomatoes' })).toBeVisible();

    await toggle.click();

    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const oil = page.getByRole('checkbox', { name: 'Olive Oil' });
    await expect(oil).toBeVisible();
    // Grouped, not filtered: it carries a real Amount like any other Item, and
    // the same rules apply to it - one contributing Unit was never ambiguous, so
    // it stays tablespoons rather than being reduced to its base unit.
    await expect(oil).toContainText('2 tablespoon');
  });

  // The toggle is cached in localStorage (so the first paint never waits on a
  // request) but stored on the User. Clearing localStorage before reloading is
  // what makes this test about the server half: with the cache gone, the group
  // can only come back open if the preference survived on the User row.
  test('the staples preference follows the user, not the browser', async ({ page, request }) => {
    await setShowPantryStaples(request, false);
    await selectOnly(page, request, stapleRecipe);
    await page.getByRole('button', { name: /pantry staples/i }).click();
    await expect(page.getByRole('button', { name: /pantry staples/i })).toHaveAttribute('aria-expanded', 'true');

    // Wait for the write to land before throwing the cache away, or this races
    // the PATCH rather than testing it. Deliberately not wrapped in a catch: a
    // failing read here is a real failure, and swallowing it would just time
    // out with "undefined" and say nothing about why.
    await expect.poll(async () => {
      const res = await request.get(`${API_HOST}/user`);
      if (!res.ok()) throw new Error(`GET /user: ${res.status()} ${await res.text()}`);
      return (await res.json()).showPantryStaples;
    }).toBe(true);

    await page.evaluate(() => window.localStorage.clear());
    await page.reload();

    // Nothing cached locally any more, so this is the server's answer.
    await expect(page.getByRole('button', { name: /pantry staples/i })).toHaveAttribute('aria-expanded', 'true');
  });
});

// The number of people is the Recipe's own to start with (`serves`), and changes
// one Recipe's share of the list rather than all of it.
test.describe('shopping list number of people', () => {
  const runId = Date.now();
  const shared = `e2e scaled ${runId}`;
  const mainName = `E2E Main ${runId}`;
  const sideName = `E2E Side ${runId}`;
  let ids: number[] = [];

  test.beforeAll(async ({ request }) => {
    await clearShoppingList(request);
    ids = [
      await createRecipe(request, {
        name: mainName, serves: 4, ingredients: [{ name: shared, quantity: '200', unit: 'gram' }],
      }),
      // Shares its only ingredient, so nothing on the list itself names it.
      await createRecipe(request, { name: sideName, ingredients: [{ name: shared, quantity: '50', unit: 'gram' }] }),
    ];
  });

  test.afterAll(async ({ request }) => {
    await clearShoppingList(request);
    for (const id of ids) await deleteRecipeById(request, id);
  });

  test('scales one recipe, recombines the list, and survives a reload', async ({ page }) => {
    await page.goto('/list');
    await page.getByRole('checkbox', { name: mainName }).click({ force: true });
    await page.getByRole('checkbox', { name: sideName }).click({ force: true });

    const item = page.getByRole('checkbox', { name: shared });
    const main = page.getByRole('group', { name: `People for ${mainName}` });
    const side = page.getByRole('group', { name: `People for ${sideName}` });
    await expect(item).toContainText('250 gram');
    await expect(main).toContainText('4 people');
    await expect(side).toContainText('2 people');

    // Three quick taps are three requests, and only the last answer counts.
    for (let i = 0; i < 3; i++) await side.getByRole('button', { name: 'One more person' }).click();
    // 200 + 50 * 5/2
    await expect(item).toContainText('325 gram');
    await expect(side).toContainText('5 people');

    // 200 * 3/4 + 125
    await main.getByRole('button', { name: 'One fewer person' }).click();
    await expect(item).toContainText('275 gram');

    await page.reload();
    await expect(main).toContainText('3 people');
    await expect(side).toContainText('5 people');
    await expect(item).toContainText('275 gram');
  });
});
