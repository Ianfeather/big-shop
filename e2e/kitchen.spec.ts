import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { API_HOST } from './env';
import { answerPhotoReads } from './photos';

// Your Kitchen, with the photo's reader stubbed at the Next.js route: there is no
// model here. Everything from its answer to the database is real.
//
// Serial, because the inventory is one list shared by the whole Account. No other
// spec touches it.
test.describe.configure({ mode: 'serial' });

type Item = { id: number; name: string; quantity: string; unit: string; location: string };

const inventory = async (request: APIRequestContext): Promise<Item[]> =>
  (await request.get(`${API_HOST}/inventory`)).json();

const summary = async (request: APIRequestContext) =>
  (await inventory(request)).map(({ name, quantity, unit, location }) => [name, quantity, unit, location].join('|'));

const photo = { name: 'fridge.png', mimeType: 'image/png', buffer: Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

test.beforeEach(async ({ request }) => {
  for (const { id } of await inventory(request)) await request.delete(`${API_HOST}/inventory/${id}`);
});

test('the account menu leads to it', async ({ page }) => {
  await page.goto('/recipes');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Your Kitchen' }).click();
  await expect(page).toHaveURL('/kitchen');
  await expect(page.getByRole('heading', { name: 'Your Kitchen' })).toBeVisible();
});

test('typing items in, changing one, removing one and undoing it', async ({ page, request }) => {
  await page.goto('/kitchen');
  await expect(page.getByText('Nothing here yet')).toBeVisible();

  const add = page.getByRole('form', { name: 'Add an item' });
  await add.getByLabel('Item').fill('celery');
  await add.getByLabel('Amount').fill('1 1/2');
  await add.getByLabel('Kept in').selectOption('fridge');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('region', { name: 'Fridge' }).getByRole('listitem')).toHaveText(/Celery\s*1\.5/);

  // The place carries over to the next one.
  await add.getByLabel('Item').fill('e2e oat milk');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('region', { name: 'Fridge' }).getByRole('listitem')).toHaveCount(2);

  await page.getByRole('button', { name: 'Edit e2e oat milk' }).click();
  const edit = page.getByRole('form', { name: 'Edit e2e oat milk' });
  await edit.getByLabel('Amount').fill('2');
  await edit.getByLabel('Unit').selectOption('litre');
  await edit.getByLabel('Kept in').selectOption('cupboard');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Cupboard' }).getByRole('listitem')).toHaveText(/2 litre/);

  await page.getByRole('button', { name: 'Remove Celery' }).click();
  await expect(page.getByText('Removed Celery.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Fridge' })).toHaveCount(0);
  expect(await summary(request)).toEqual(['e2e oat milk|2|litre|cupboard']);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('region', { name: 'Fridge' }).getByRole('listitem')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Fridge' }).getByRole('listitem')).toHaveCount(1);
  expect(await summary(request)).toEqual(['Celery|1.5||fridge', 'e2e oat milk|2|litre|cupboard']);
});

test('checking what two photos show before saving it', async ({ page, request }) => {
  await request.post(`${API_HOST}/inventory`, { data: [{ name: 'celery', quantity: '3', unit: '', location: 'fridge' }] });
  const item = (name: string, quantity: string, unit: string, unsure = false) =>
    ({ name, quantity, unit, location: 'fridge', unsure });
  const answers = [
    [item('Celery', '1', ''), item('e2e salsa', '', ''), item('e2e pesto', '1', 'jar', true)],
    [item('e2e salsa', '1', 'jar'), item('e2e mystery', '', '', true)],
  ];
  await answerPhotoReads(page, () => ({ items: answers.shift() }));

  await page.goto('/kitchen');
  await page.locator('input[type=file]').setInputFiles([photo, photo]);

  const found = page.getByRole('region', { name: 'Found in your photos' });
  await expect(found.getByRole('listitem')).toHaveCount(4);
  await expect(found.getByRole('checkbox', { name: 'e2e pesto' })).not.toBeChecked();
  await expect(found.getByText('Already in your kitchen as 3. This replaces it.')).toBeVisible();

  // Nothing is saved until it is asked for.
  expect(await summary(request)).toEqual(['Celery|3||fridge']);

  // Naming the mystery says it is right.
  await found.getByRole('button', { name: 'Edit e2e mystery' }).click();
  await found.getByLabel('Item').fill('e2e hummus');
  await expect(found.getByRole('checkbox', { name: 'e2e hummus' })).toBeChecked();

  await page.getByRole('button', { name: 'Add 3 items' }).click();
  await expect(page.getByText('Added 3 items.')).toBeVisible();
  await expect(found).toHaveCount(0);
  expect(await summary(request)).toEqual(['Celery|1||fridge', 'e2e hummus|||fridge', 'e2e salsa|1|jar|fridge']);
});
