import { test, expect } from './fixtures';

// The "Nothing open yet" illustration fills the empty column beside the recipes.
// Where the columns stack it would sit above them instead, pushing them off the
// first screen, so it is hidden there. 800px is where the layout splits in two.
test.describe('the Your Recipes page', () => {
  test('starts with the recipes when the columns stack', async ({ page }) => {
    await page.setViewportSize({ width: 799, height: 664 });
    await page.goto('/recipes');

    await expect(page.getByPlaceholder('Search...')).toBeInViewport();
    await expect(page.getByText('Nothing open yet')).toBeHidden();
    await expect(page.getByRole('img', { name: 'An open recipe book' })).toBeHidden();

    await page.setViewportSize({ width: 390, height: 664 });
    await expect(page.getByPlaceholder('Search...')).toBeInViewport();
    await expect(page.getByText('Nothing open yet')).toBeHidden();
  });

  test('keeps the illustration beside the recipes on a wide screen', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 664 });
    await page.goto('/recipes');

    await expect(page.getByText('Nothing open yet')).toBeVisible();
    await expect(page.getByRole('img', { name: 'An open recipe book' })).toBeVisible();
  });
});
