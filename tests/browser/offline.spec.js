import { expect, test } from '@playwright/test';
import { populatedBoard, seedClient } from './helpers.js';

test('keeps export available when cached JavaScript loads the updated review header', async ({ browserName, page }) => {
  test.skip(browserName !== 'chromium', 'The authoritative PWA check runs in Chromium.');

  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const name = (await caches.keys()).find(key => key.startsWith('deltaboard-v'));
    const cache = await caches.open(name);
    // The previous app.js only reveals the download button when review starts.
    await cache.put('/js/app.js', new Response("document.getElementById('download-btn').style.display = '';", {
      headers: { 'Content-Type': 'text/javascript' }
    }));
  });

  await page.goto('/board/cached-review');
  await expect(page.getByRole('button', { name: /Export Markdown/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New round' })).toBeHidden();
});

test('loads the cached app shell while offline', async ({ browserName, context, page }) => {
  test.skip(browserName !== 'chromium', 'The authoritative PWA check runs in Chromium.');

  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);

  try {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Simple retrospectives for teams' }))
      .toBeVisible();
    await expect(page.locator('#offline-chip')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('loads a locally persisted board while offline', async ({ browserName, context, page }) => {
  test.skip(browserName !== 'chromium', 'The authoritative PWA check runs in Chromium.');

  const boardId = `offline-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await seedClient(context, { boardId, board: populatedBoard });
  await page.goto(`/board/${boardId}`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.getByText('Clear collaboration')).toBeVisible();
  await page.reload();
  await context.setOffline(true);

  try {
    await page.reload();
    await expect(page.getByText('Clear collaboration')).toBeVisible();
    await expect(page.locator('#offline-chip')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
