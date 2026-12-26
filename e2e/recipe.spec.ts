import { test, expect } from './fixtures';
import { createRecipe, deleteRecipeByName, findRecipeIdByName } from './api';
import { API_HOST } from './env';

// Each test creates its own uniquely-named, throwaway Recipe and cleans up
// after itself via a direct API call (not through the UI, so cleanup doesn't
// depend on the thing under test working) - the dev DB is shared across runs
// and never reset, so nothing here can rely on starting from an empty state.
function uniqueName(label: string) {
  return `E2E ${label} ${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

test.describe('recipe management', () => {
  let recipeName: string | undefined;

  test.afterEach(async ({ request }) => {
    if (!recipeName) return;
    await deleteRecipeByName(request, recipeName);
    recipeName = undefined;
  });

  test('add a recipe', async ({ page, request }) => {
    recipeName = uniqueName('Add');

    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Enter Manually' }).click();
    await page.getByLabel('Recipe Name').fill(recipeName);
    // exact: getByLabel matches substrings, and the sidebar lists every
    // Recipe as a checkbox labelled with its name - so while
    // recipe-import.spec.ts's "E2E Method Link" exists in a parallel worker,
    // a bare 'Method' matches that too and fails strict mode.
    await page.getByLabel('Method', { exact: true }).fill('Combine everything and cook until done.');
    await page.getByRole('button', { name: 'Save Recipe' }).click();

    await expect(page).toHaveURL(/\/recipes\/\d+$/);
    await expect(page.getByRole('heading', { name: recipeName })).toBeVisible();
    await expect(page.getByText('Recipe saved')).toBeVisible();
    await expect(findRecipeIdByName(request, recipeName)).resolves.toBeTruthy();
  });

  test('see a recipe\'s macros per person', async ({ page, request }) => {
    recipeName = uniqueName('Macros');
    // Seeded: spaghetti is 371 calories per 100 g, and nobody has figures for celery.
    const id = await createRecipe(request, {
      name: recipeName,
      serves: 4,
      ingredients: [
        { name: 'Spaghetti', quantity: '400', unit: 'gram' },
        { name: 'Celery', quantity: '100', unit: 'gram' },
      ],
    });

    await page.goto(`/recipes/${id}`);

    const macros = page.getByRole('region', { name: 'Macros per person' });
    await expect(macros).toContainText('Calories371');
    await expect(macros).toContainText('Doesn’t count celery.');
  });

  test('edit a recipe', async ({ page, request }) => {
    recipeName = uniqueName('Edit');
    // Ingredients come from the API, not the UI's bulk-parse box - that box
    // makes a real LLM call, which is out of scope for these flows - see
    // e2e/recipe-import.spec.ts, which covers import with the route stubbed.
    const id = await createRecipe(request, {
      name: recipeName,
      method: 'Original method.',
      ingredients: [{ name: 'flour', quantity: '200', unit: 'gram' }],
    });

    await page.goto(`/recipes/${id}/edit`);

    const updatedName = `${recipeName} (updated)`;
    await page.getByLabel('Recipe Name').fill(updatedName);
    await page.getByLabel('Method', { exact: true }).fill('Updated method.');
    await page.getByLabel('Quantity').fill('350');
    await page.getByRole('button', { name: 'Update Recipe' }).click();

    await expect(page).toHaveURL(new RegExp(`/recipes/${id}$`));
    await expect(page.getByRole('heading', { name: updatedName })).toBeVisible();
    await expect(page.getByText('Recipe saved')).toBeVisible();
    recipeName = updatedName; // so afterEach cleans up under the new name
  });

  test('delete a recipe', async ({ page, request }) => {
    recipeName = uniqueName('Delete');
    const id = await createRecipe(request, { name: recipeName });

    await page.goto(`/recipes/${id}/edit`);
    await page.getByRole('button', { name: 'Delete Recipe' }).click();

    await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByRole('checkbox', { name: recipeName })).toHaveCount(0);

    recipeName = undefined; // deletion under test already cleaned this up
  });

  // The status code is the whole contract - a 500 here told every client "the
  // server is broken" for a Recipe that was simply not there, and made teardown
  // flaky (follow-ups.md #56). Written here before the Go tests had a database
  // to reach that branch with; a new case like it belongs in
  // api/internal/pkg/app/recipe_db_test.go.
  test('deleting a recipe that is not there is a 404, not a 500', async ({ request }) => {
    const res = await request.delete(`${API_HOST}/recipe`, { data: { id: 2_000_000_000 } });
    expect(res.status()).toBe(404);
  });
});
