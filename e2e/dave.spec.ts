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

  test('an old link to /dave opens the panel over the shopping list', async ({ page }) => {
    await page.goto('/dave');
    await expect(page.getByRole('dialog', { name: 'Chat with Dave' })).toBeVisible();
    await expect(page).toHaveURL(/\/list$/);
  });
});
