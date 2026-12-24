import { test, expect } from './fixtures';

// The chat page, with the model stubbed out at the Next.js API route for the
// reason recipe-import.spec.ts gives. What Dave says and which tools it calls
// are covered by pages/api/dave/chat.test.mts and the evals.
const PLACEHOLDER = 'Ask Dave about meal planning, recipes, or shopping lists...';

test.describe('chat with Dave', () => {
  test('a message is sent with the conversation and the reply is shown', async ({ page }) => {
    let authorization: string | undefined;
    let sent: { messages: { role: string; content: string }[] } | undefined;
    await page.route('**/api/dave/chat', async (route) => {
      sent = route.request().postDataJSON();
      authorization = route.request().headers().authorization;
      await route.fulfill({ json: { message: { role: 'assistant', content: 'Try the chilli.' } } });
    });

    await page.goto('/dave');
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

    await page.goto('/dave');
    await page.getByPlaceholder(PLACEHOLDER).fill('Hello?');
    await page.getByRole('button', { name: 'Send' }).click();

    await expect(page.getByText(/having trouble connecting/)).toBeVisible();
    await expect(page.getByPlaceholder(PLACEHOLDER)).toBeEnabled();
  });
});
