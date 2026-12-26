import { devices } from '@playwright/test';
import { test, expect } from './fixtures';

// Every page opens cleanly: its heading renders, nothing is logged as an error,
// and nothing it asks this app for is refused. The other specs assert on what
// they came for and would pass over a broken request elsewhere on the page.
//
// Recipe 1 is seeded by docker/mysql-seed/dev-seed.sql.
const PAGES: [path: string, heading: string][] = [
  ['/', 'Start with one recipe. The list builds itself.'],
  ['/recipes', 'Your Recipes'],
  ['/recipes/1', 'Spaghetti Bolognese'],
  ['/recipes/new', 'Add New Recipe'],
  ['/list', 'Your shopping list'],
  ['/kitchen', 'Your Kitchen'],
  ['/account', 'Your account'],
  ['/support', 'Stuck, or got something to say?'],
  ['/privacy', 'What we store, and who else sees it.'],
  ['/error', 'Something broke there.'],
  ['/link/confirm', 'Nothing to link'],
];

const { viewport, userAgent, isMobile, hasTouch } = devices['iPhone 13'];

for (const [size, options] of [
  ['desktop', {}],
  ['phone', { viewport, userAgent, isMobile, hasTouch }],
] as const) {
  test.describe(`pages open cleanly on a ${size}`, () => {
    test.use(options);

    for (const [path, heading] of PAGES) {
      test(path, async ({ page, baseURL }) => {
        const problems: string[] = [];
        page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
        page.on('console', (m) => {
          if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
        });
        page.on('response', (r) => {
          if (r.status() >= 400 && new URL(r.url()).hostname === new URL(baseURL!).hostname) {
            problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
          }
        });

        await page.goto(path);
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
        await page.waitForLoadState('networkidle');

        expect(problems).toEqual([]);
        // Sideways scrolling is how a layout that does not fit shows up.
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
      });
    }
  });
}
