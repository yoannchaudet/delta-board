import { expect, test } from '@playwright/test';
import { openBoard, uniqueBoardId } from './helpers.js';

test('shows a check only for personal readiness, even in forced colors', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await openBoard(page, uniqueBoardId('ready-icon'));

  const ready = page.getByRole('button', { name: "I'm ready", exact: true });
  const circle = ready.locator('circle');
  const check = ready.locator('path');
  await expect(circle).toBeVisible();
  await expect(check).toBeHidden();
  await ready.press('Space');
  await expect(ready).toHaveAttribute('aria-pressed', 'true');
  await expect(circle).toBeHidden();
  await expect(check).toBeVisible();
  await ready.press('Space');
  await expect(ready).toHaveAttribute('aria-pressed', 'false');
  await expect(circle).toBeVisible();
  await expect(check).toBeHidden();
});

test('shows static reconnecting and disconnected labels at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  let connection;
  await page.routeWebSocket('**/ws', socket => {
    if (connection) return;
    connection = socket;
    socket.onMessage(raw => {
      if (JSON.parse(raw).type === 'hello') {
        socket.send(JSON.stringify({ type: 'welcome', participantCount: 20, readyCount: 19 }));
      }
    });
  });
  await openBoard(page);
  const status = page.locator('#connection-status');
  await expect(status).toHaveText('Connection status: Connected and syncing changes');
  await connection.close({ code: 1001 });
  await expect(status).toHaveText('Connection status: Reconnecting');
  await expect(status).toHaveCSS('animation-name', 'none');
  const reconnecting = status.getByText('Reconnecting', { exact: true });
  await expect(reconnecting).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#ready-btn')).toBeInViewport({ ratio: 1 });

  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await expect(reconnecting).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window._connection.disconnect());
  await expect(status).toHaveText('Connection status: Disconnected');
  await expect(status.getByText('Disconnected', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeInViewport({ ratio: 1 });
});
