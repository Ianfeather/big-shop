import { test, expect } from './fixtures';
import { createRecipe, deleteRecipeById } from './api';

// Narrowing the sidebar's Recipes by Tag. Only this file's own Recipes are
// asserted on: other spec files add and delete theirs alongside it.
//
// Serial so that beforeAll runs once. With a worker per test it runs twice at
// the same moment, and two tagged Recipes saved together can deadlock in MySQL
// (insertTags' DELETE takes a gap lock), which the API answers with a 500.
test.describe.configure({ mode: 'serial' });

test.describe('tag filter', () => {
  const runId = Date.now();
  const vegetarian = `E2E Tag Vegetarian ${runId}`;
  const batchCook = `E2E Tag Batch Cook ${runId}`;
  const untagged = `E2E Tag None ${runId}`;
  const ids: number[] = [];

  test.beforeAll(async ({ request }) => {
    ids.push(await createRecipe(request, { name: vegetarian, tags: ['Vegetarian'] }));
    ids.push(await createRecipe(request, { name: batchCook, tags: ['Batch Cook'] }));
    ids.push(await createRecipe(request, { name: untagged }));
  });

  test.afterAll(async ({ request }) => {
    for (const id of ids) await deleteRecipeById(request, id);
  });

  test('narrows to a tag, widens with a second, and clears', async ({ page }) => {
    const recipe = (name: string) => page.getByRole('checkbox', { name });

    await page.goto('/recipes');
    await expect(recipe(untagged)).toBeAttached();

    await page.getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('button', { name: 'Vegetarian', exact: true }).click();
    await expect(recipe(vegetarian)).toBeAttached();
    await expect(recipe(batchCook)).toHaveCount(0);
    await expect(recipe(untagged)).toHaveCount(0);

    // Tags combine with OR.
    await page.getByRole('button', { name: 'Batch Cook', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Filter (2 selected)' })).toBeVisible();
    await expect(recipe(vegetarian)).toBeAttached();
    await expect(recipe(batchCook)).toBeAttached();
    await expect(recipe(untagged)).toHaveCount(0);

    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(recipe(untagged)).toBeAttached();
  });

  test('narrows what a search can find', async ({ page }) => {
    await page.goto('/recipes');
    await page.getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('button', { name: 'Vegetarian', exact: true }).click();
    await page.getByPlaceholder('Search...').fill(String(runId));

    await expect(page.getByRole('checkbox', { name: vegetarian })).toBeAttached();
    await expect(page.getByRole('checkbox', { name: batchCook })).toHaveCount(0);
  });
});
