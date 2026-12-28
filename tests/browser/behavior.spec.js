import { expect, test } from '@playwright/test';
import {
  BOARD_ID,
  cardWithText,
  openBoard,
  populatedBoard,
  seedClient,
  uniqueBoardId,
  waitForParticipants
} from './helpers.js';

test.describe('saved board activity', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('shows local time and only promotes boards after changes', async ({ page }) => {
    const boardId = uniqueBoardId('sparkly-capybara');
    const legacyId = uniqueBoardId('legacy');
    const activity = '2026-01-20T01:45:00.000Z';
    await page.clock.install({ time: new Date('2026-01-21T12:00:00Z') });
    await page.goto('/');
    await page.evaluate(({ id, legacyId, board, timestamp }) => {
      localStorage.setItem(`deltaboard-${legacyId}`, JSON.stringify({
        version: 1, phase: 'forming', cards: [], votes: []
      }));
      localStorage.setItem(`deltaboard-${id}`, JSON.stringify({
        ...board, phase: 'reviewing', lastModified: Date.parse(timestamp)
      }));
    }, { id: boardId, legacyId, board: populatedBoard, timestamp: activity });

    await openBoard(page, boardId);
    await page.clock.fastForward(2100); // Complete the join window with no peers.
    await page.goto('/');

    const boards = page.locator('.board-card');
    await expect(boards.first()).toContainText(boardId);
    await expect(boards.first()).toContainText('2 cards · 1 vote');
    await expect(boards.first().locator('time')).toHaveAttribute('datetime', activity);
    await expect(boards.first().locator('time')).toHaveText(/Jan 19, 2026.*5:45\sPM/);
    await expect(boards.last()).toContainText(legacyId);
    await expect(boards.last().locator('time')).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.locator('#landing-page').evaluate(main => main.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await boards.first().evaluate(card => card.scrollWidth <= card.clientWidth)).toBe(true);

    await boards.last().getByRole('link').click();
    await page.locator('#card-input-text').fill('New activity');
    await page.locator('#card-input-text').press('ControlOrMeta+Enter');
    await page.goto('/');
    await expect(boards.first()).toContainText(legacyId);
    await expect(boards.first().locator('time')).toHaveText(/Jan 21, 2026.*4:00\sAM/);
  });
});

test('creates and reopens a locally persisted board', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Simple retrospectives for teams' }))
    .toBeVisible();

  await page.getByRole('button', { name: 'Create New Board' }).click();
  await expect(page).toHaveURL(/\/board\/[a-z]+-[a-z]+-[a-z0-9]{4}$/);
  const boardUrl = page.url();
  await expect(page.locator('#connection-status'))
    .toHaveAttribute('title', 'Connected and syncing changes');

  await page.locator('#card-input-text').fill('A persistent thought');
  await page.getByRole('button', { name: /Add to Went Well/ }).click();
  await expect(cardWithText(page, 'A persistent thought')).toBeVisible();

  await page.reload();
  await expect(cardWithText(page, 'A persistent thought')).toBeVisible();
  expect(page.url()).toBe(boardUrl);
});

test('synchronizes cards, ownership, edits, votes, and deletion', async ({ browser, isMobile }) => {
  const boardId = uniqueBoardId('sync');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  await seedClient(ownerContext, { clientId: 'client-owner' });
  await seedClient(peerContext, { clientId: 'client-peer' });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(owner, 2);
    await waitForParticipants(peer, 2);

    await owner.locator('#card-input-text').fill('Shared success');
    await owner.locator('#card-input-text').press('ControlOrMeta+Enter');

    const ownerCard = cardWithText(owner, 'Shared success');
    const peerCard = cardWithText(peer, 'Shared success');
    await expect(ownerCard).toBeVisible();
    await expect(peerCard).toBeVisible();
    await expect(ownerCard.getByRole('button', { name: 'Edit' })).toHaveCount(1);
    await expect(peerCard.getByRole('button', { name: 'Edit' })).toHaveCount(0);

    await peerCard.getByTitle('Vote').click();
    await expect(ownerCard.locator('.card-votes')).toHaveText('1');

    if (!isMobile) await ownerCard.hover();
    await ownerCard.getByRole('button', { name: 'Edit' }).click();
    await owner.locator('#card-input-text').fill('Shared success, clarified');
    await owner.getByRole('button', { name: /Save to Delta/ }).click();
    await expect(peer.locator('#delta-cards')).toContainText('Shared success, clarified');

    owner.on('dialog', dialog => dialog.accept());
    const editedCard = cardWithText(owner, 'Shared success, clarified');
    if (!isMobile) await editedCard.hover();
    await editedCard.getByRole('button', { name: 'Delete' }).click();
    await expect(cardWithText(peer, 'Shared success, clarified')).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('reaches quorum, freezes review, and exports ordered markdown', async ({ browser }) => {
  const boardId = uniqueBoardId('review');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  await seedClient(ownerContext, { clientId: 'client-owner' });
  await seedClient(peerContext, { clientId: 'client-peer' });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(owner, 2);

    await owner.locator('#card-input-text').fill('Ready to export');
    await owner.getByRole('button', { name: /Add to Went Well/ }).click();
    await expect(cardWithText(peer, 'Ready to export')).toBeVisible();
    await peer.getByTitle('Vote').click();

    await owner.getByRole('button', { name: /I'm ready/ }).click();
    await peer.getByRole('button', { name: /I'm ready/ }).click();
    await expect(owner.locator('#quorum-banner-wrapper')).toHaveClass(/visible/);

    owner.on('dialog', dialog => dialog.accept());
    await owner.getByRole('button', { name: 'Start Review' }).click();
    await expect(peer.locator('#phase-chip')).toBeVisible();
    await expect(peer.locator('.card-input')).toBeHidden();

    const downloadPromise = owner.waitForEvent('download');
    await owner.getByRole('button', { name: /Export Markdown/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${boardId}.md`);
    const markdown = await download.createReadStream();
    let content = '';
    for await (const chunk of markdown) content += chunk.toString();
    expect(content).toContain(`# ${boardId}`);
    expect(content).toContain('- Ready to export (1 vote)');
    expect(content).toContain('## Delta\n\n_No cards._');
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('rejects a duplicate browser identity with a friendly error', async ({ context }) => {
  const boardId = uniqueBoardId('duplicate');
  await seedClient(context, { clientId: 'same-client' });
  const first = await context.newPage();
  const duplicate = await context.newPage();

  await openBoard(first, boardId);
  await duplicate.goto(`/board/${boardId}`);

  await expect(duplicate.locator('#error-overlay')).toBeVisible();
  await expect(duplicate.locator('#error-message'))
    .toHaveText('This board is already open in another tab.');
});

test('reconnects and converges locally created offline work', async ({ browser }) => {
  const boardId = uniqueBoardId('reconnect');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  await seedClient(ownerContext, { clientId: 'reconnect-owner' });
  await seedClient(peerContext, { clientId: 'reconnect-peer' });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(owner, 2);

    await owner.evaluate(() => window._connection.disconnect());
    await expect(owner.getByRole('button', { name: 'Reconnect' })).toBeVisible();

    await owner.locator('#card-input-text').fill('Created while disconnected');
    await owner.getByRole('button', { name: /Add to Went Well/ }).click();
    await expect(cardWithText(owner, 'Created while disconnected')).toBeVisible();
    await expect(cardWithText(peer, 'Created while disconnected')).toHaveCount(0);

    await owner.getByRole('button', { name: 'Reconnect' }).click();
    await expect(owner.locator('#connection-status'))
      .toHaveAttribute('title', 'Connected and syncing changes');
    await expect(cardWithText(peer, 'Created while disconnected')).toBeVisible();
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('returns the branded 404 page for an unknown route', async ({ page }) => {
  const response = await page.goto('/not-a-real-page');

  expect(response.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'We looked everywhere.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to boards' })).toHaveAttribute('href', '/');
});
