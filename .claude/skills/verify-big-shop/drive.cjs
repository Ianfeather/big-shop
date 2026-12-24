#!/usr/bin/env node
// Drives the running app through one journey and keeps the evidence.
//
//   node .claude/skills/verify-big-shop/drive.cjs <journey.cjs> [evidence-dir]
//
// A journey is a module exporting `async ({ page, api, expect, shot }) => {}`:
//   page    a Playwright page with the cookie question already answered
//   api     a Playwright request context for reading the API back:
//           api.get('recipes') is GET /api/bigshop/recipes
//   shot    await shot('name') writes <evidence-dir>/name.png
//
// Env: BASE_URL (default http://localhost:3000), PHONE=true for a phone-sized
// screen.
//
// Exits 1 if the journey throws, if a request to this app fails with a 4xx or
// 5xx, or if the page logs an error. A journey that provokes one on purpose
// lists it: `module.exports.allow = [/404/]`.
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices, expect } = require('@playwright/test');

const [journeyFile, evidenceDir = '/tmp/bigshop-evidence'] = process.argv.slice(2);
if (!journeyFile) {
  console.error('usage: drive.cjs <journey.cjs> [evidence-dir]');
  process.exit(2);
}
const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const cloudBrowser = '/opt/pw-browsers/chromium';

(async () => {
  const journey = require(path.resolve(journeyFile));
  const allow = journey.allow || [];
  const problems = [];
  const note = text => {
    if (!allow.some(pattern => pattern.test(text))) problems.push(text);
  };

  fs.mkdirSync(evidenceDir, { recursive: true });
  const browser = await chromium.launch(
    fs.existsSync(cloudBrowser) ? { executablePath: cloudBrowser } : {}
  );
  try {
    const context = await browser.newContext({
      ...(process.env.PHONE === 'true'
        ? devices['iPhone 13']
        : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }),
      baseURL: base,
    });
    const page = await context.newPage();
    page.on('pageerror', e => note(`page error: ${e.message}`));
    page.on('console', m => m.type() === 'error' && note(`console error: ${m.text()}`));
    page.on('response', r => {
      if (r.url().startsWith(base) && r.status() >= 400) {
        note(`${r.status()} ${r.request().method()} ${r.url()}`);
      }
    });

    // The banner covers the bottom of every page until it is answered.
    await page.goto('/');
    const decline = page.getByRole('button', { name: 'Decline analytics' });
    await decline.click();
    await decline.waitFor({ state: 'hidden' });
    // Next.js's development badge, which can swallow clicks.
    await context.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = 'nextjs-portal { display: none !important; }';
        document.head.appendChild(style);
      });
    });

    const api = await require('@playwright/test').request.newContext({
      baseURL: `${base}/api/bigshop/`,
    });
    const shot = async name => {
      const file = path.join(evidenceDir, `${name}.png`);
      await page.screenshot({ path: file });
      console.log(`evidence: ${file}`);
    };
    try {
      await journey({ page, api, expect, shot });
    } catch (e) {
      await shot('failed');
      throw e;
    } finally {
      await api.dispose();
    }
  } finally {
    await browser.close();
  }

  if (problems.length) throw new Error(`the journey finished, but:\n  ${problems.join('\n  ')}`);
  console.log(`PASS ${journeyFile}`);
})().catch(e => {
  console.error(`FAIL ${journeyFile}\n${e.message}`);
  process.exit(1);
});
