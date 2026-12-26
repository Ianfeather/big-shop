import type { Page } from '@playwright/test';

// Answers for the model when the page sends a photo: `next` gives what was in each
// one, in the order they were sent, or undefined for one that cannot be read. The
// page is told once that the reading is still going, as it usually is.
export async function answerPhotoReads(page: Page, next: () => unknown) {
  const reads: { result: unknown; asked: boolean }[] = [];

  await page.route('**/api/recipe-image', (route) => {
    reads.push({ result: next(), asked: false });
    return route.fulfill({ json: { id: `resp_${reads.length - 1}` } });
  });
  await page.route('**/api/recipe-image/result', (route) => {
    const read = reads[Number(route.request().postDataJSON().id.replace('resp_', ''))];
    if (!read.asked) {
      read.asked = true;
      return route.fulfill({ json: { status: 'reading' } });
    }
    return route.fulfill({ json: read.result ? { status: 'done', result: read.result } : { status: 'failed' } });
  });
}
