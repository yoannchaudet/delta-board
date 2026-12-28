import { expect, test } from '@playwright/test';
import { populatedBoard, seedClient } from './helpers.js';

test('loads the redesign on the first visit with pre-update assets cached', async ({ browserName, page }) => {
  test.skip(browserName !== 'chromium', 'The authoritative PWA check runs in Chromium.');

  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const [name] = await caches.keys();
    const cache = await caches.open(name);
    await cache.put('/css/styles.css', new Response('', { headers: { 'Content-Type': 'text/css' } }));
    await cache.put('/js/theme.js', new Response('', { headers: { 'Content-Type': 'text/javascript' } }));
  });

  await page.reload();
  await expect(page.locator('.mascot .trail')).toHaveCSS('fill', 'none');
  await expect(page.getByRole('button', { name: 'Create a board' })).toBeVisible();
});

test('loads the cached app shell while offline', async ({ browserName, context, page }) => {
  test.skip(browserName !== 'chromium', 'The authoritative PWA check runs in Chromium.');

  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto('/missing-page');
  await expect(page.getByRole('heading', { name: 'We looked everywhere.' })).toBeVisible();
  await context.setOffline(true);

  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'A team retro in two columns.' }))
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
