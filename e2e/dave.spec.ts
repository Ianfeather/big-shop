import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

// The chat panel, with the model stubbed out at the Next.js API route for the
// reason recipe-import.spec.ts gives. What Dave says and which tools it calls
// are covered by pages/api/dave/chat.test.mts and the evals.
const PLACEHOLDER = 'Ask Dave about meal planning, recipes, or shopping lists...';

// On a page that never touches the Shopping List, which other spec files share.
// Dave changing the list under the page is in shopping-list.spec.ts.
const openDave = async (page: Page) => {
  await page.goto('/recipes');
  await page.getByRole('button', { name: 'Chat with Dave' }).click();
  await expect(page.getByRole('dialog', { name: 'Chat with Dave' })).toBeVisible();
};

test.describe('chat with Dave', () => {
  test('a message is sent with the conversation and the reply is shown', async ({ page }) => {
    let authorization: string | undefined;
    let sent: { messages: { role: string; content: string }[] } | undefined;
    await page.route('**/api/dave/chat', async (route) => {
      sent = route.request().postDataJSON();
      authorization = route.request().headers().authorization;
      await route.fulfill({ json: { message: { role: 'assistant', content: 'Try the chilli.' } } });
    });

    await openDave(page);
    const send = page.getByRole('button', { name: 'Send' });
    await expect(send).toBeDisabled();

    await page.getByPlaceholder(PLACEHOLDER).fill('What is for dinner?');
    await send.click();

    await expect(page.getByText('What is for dinner?')).toBeVisible();
    await expect(page.getByText('Try the chilli.')).toBeVisible();
    await expect(page.getByPlaceholder(PLACEHOLDER)).toHaveValue('');
    expect(authorization).toMatch(/^Bearer ./);
    expect(sent?.messages.map((m) => m.role)).toEqual(['assistant', 'user']);
    expect(sent?.messages.at(-1)?.content).toBe('What is for dinner?');
  });

  test('a failure is answered in the chat, and the next message can still be sent', async ({ page }) => {
    await page.route('**/api/dave/chat', (route) =>
      route.fulfill({ status: 500, json: { error: 'no' } })
    );

    await openDave(page);
    await page.getByPlaceholder(PLACEHOLDER).fill('Hello?');
    await page.getByRole('button', { name: 'Send' }).click();

    await expect(page.getByText(/having trouble connecting/)).toBeVisible();
    await page.getByPlaceholder(PLACEHOLDER).fill('Hello again?');
    await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  test('the conversation survives closing the panel and changing page', async ({ page }) => {
    await page.route('**/api/dave/chat', (route) =>
      route.fulfill({ json: { message: { role: 'assistant', content: '1. Chilli\n2. Ragu' } } })
    );

    await openDave(page);
    await page.getByPlaceholder(PLACEHOLDER).fill('Two ideas?');
    await page.keyboard.press('Enter');
    const answer = page.getByText('1. Chilli');
    await expect(answer).toBeVisible();
    // Dave's lists are plain text, one item to a line.
    expect(await answer.innerText()).toBe('1. Chilli\n2. Ragu');

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('link', { name: 'Shopping List' }).click();
    await expect(page).toHaveURL(/\/list$/);
    await page.getByRole('button', { name: 'Chat with Dave' }).click();
    await expect(answer).toBeVisible();

    await page.getByRole('button', { name: 'Close chat' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a recipe Dave found on the web is imported from its button', async ({ page }) => {
    const suggestion = (name: string) =>
      ({ name, url: `https://food.example/${name.toLowerCase()}?a=1&b=2`, site: 'food.example', why: 'Like your chilli.' });
    await page.route('**/api/dave/chat', (route) => route.fulfill({ json: { message: {
      role: 'assistant', content: 'Something new.', searchId: 'resp_1'
    } } }));
    const results = [{ status: 'searching' }, { status: 'done', searches: 1, suggestions: [suggestion('Laksa'), suggestion('Pho')] }];
    await page.route('**/api/dave/search', (route) => {
      expect(route.request().postDataJSON()).toEqual({ id: 'resp_1' });
      return route.fulfill({ json: results.shift() });
    });
    const fetched: string[] = [];
    await page.route('**/api/parse-recipe-url', (route) => {
      const { url } = route.request().postDataJSON();
      fetched.push(url);
      return route.fulfill({ json: { name: `Imported ${url}`, method: '', tags: [], ingredients: [{ name: 'noodle', quantity: '1', unit: '' }] } });
    });

    await openDave(page);
    await page.getByPlaceholder(PLACEHOLDER).fill('Something new?');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Searching the web/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Laksa', exact: true })).toHaveAttribute('href', suggestion('Laksa').url);

    // The second time, the import page is already open under the panel.
    for (const name of ['Laksa', 'Pho']) {
      const { url } = suggestion(name);
      await page.getByRole('link', { name: `Import ${name}` }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(/\/recipes\/new$/);
      await expect(page.getByLabel('Recipe URL')).toHaveValue(url);
      await expect(page.locator(`input[value="Imported ${url}"]`)).toBeVisible();
      await page.getByRole('button', { name: 'Chat with Dave' }).click();
    }
    expect(fetched).toEqual([suggestion('Laksa').url, suggestion('Pho').url]);
  });

  test('a failed web search says so, and keeps the Undo for what else Dave did', async ({ page }) => {
    await page.route('**/api/dave/chat', (route) => route.fulfill({ json: { message: {
      role: 'assistant', content: 'Something new.', searchId: 'resp_1', undo: [{ name: 'remove_extra_items', arguments: { names: ['milk'] } }]
    } } }));
    await page.route('**/api/dave/search', (route) => route.fulfill({ status: 502, json: {} }));

    await openDave(page);
    await page.getByPlaceholder(PLACEHOLDER).fill('Add milk and find something new');
    await page.keyboard.press('Enter');

    await expect(page.getByText(/my search of the web didn't work/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  test('an old link to /dave opens the panel over the shopping list', async ({ page }) => {
    await page.goto('/dave');
    await expect(page.getByRole('dialog', { name: 'Chat with Dave' })).toBeVisible();
    await expect(page).toHaveURL(/\/list$/);
  });
});
