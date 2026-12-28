import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { createVote } from '../../src/DeltaBoard.Server/wwwroot/js/types.js';
import {
  cardWithText,
  openBoard,
  populatedBoard,
  seedClient,
  uniqueBoardId,
  waitForParticipants
} from './helpers.js';

test('creates and reopens a locally persisted board', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A team retro in two columns.' }))
    .toBeVisible();

  await page.getByRole('button', { name: 'Create a board' }).click();
  await expect(page).toHaveURL(/\/board\/[a-z]+-[a-z]+-[a-z0-9]{4}$/);
  const boardUrl = page.url();
  await expect(page.locator('#connection-status'))
    .toHaveAttribute('title', 'Connected and syncing changes');

  await page.locator('#card-input-text').fill('A persistent thought');
  await page.getByRole('button', { name: 'Add to Went well' }).click();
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
    await peer.goto('/');
    await expect(peer.locator('.board-card-meta')).toHaveText('0 cards · 0 votes');
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('shows the same visible vote total for a reviewed board and its clone', async ({ page }) => {
  const boardId = uniqueBoardId('clone');
  const board = {
    ...populatedBoard,
    phase: 'reviewing',
    cards: [
      ...populatedBoard.cards,
      { ...populatedBoard.cards[0], id: 'deleted', text: 'Removed', rev: 2, isDeleted: true }
    ],
    votes: [
      ...populatedBoard.votes,
      createVote('card-delta', 'client-owner'),
      createVote('card-delta', 'client-other'),
      createVote('deleted', 'client-peer')
    ]
  };
  await seedClient(page.context(), { boardId, board });
  await openBoard(page, boardId);
  await expect(page.locator('.card-votes')).toHaveText(['1', '2']);

  await page.goto('/');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: `Clone board ${boardId}` }).click();
  await expect(page).toHaveURL(/\/board\//);

  await page.goto('/');
  await expect(page.locator('.board-card-meta')).toHaveText(['2 cards · 3 votes', '2 cards · 3 votes']);
});

test('updates review readiness as people join and leave and lets an unready participant start', async ({ browser, page }) => {
  const boardId = uniqueBoardId('ready');
  const presence = page.locator('#participant-count');
  const start = page.getByRole('button', { name: 'Start Review' });
  const first = await browser.newPage();
  const second = await browser.newPage();
  const late = await browser.newPage();

  try {
    await openBoard(page, boardId);
    await expect(presence).toHaveText('1 online · 0 ready · 1 needed for review');
    await openBoard(first, boardId);
    await first.getByRole('button', { name: /I'm ready/ }).click();
    await expect(presence).toHaveText('2 online · 1 ready · 2 needed for review');
    await expect(start).toBeHidden();

    await openBoard(second, boardId);
    await second.getByRole('button', { name: /I'm ready/ }).click();
    await expect(presence).toHaveText('3 online · 2 ready · 2 needed for review');
    await expect(page.getByRole('heading', { name: 'Anyone can start the review' })).toBeVisible();
    await expect(start).toBeVisible();

    await second.getByRole('button', { name: /I'm ready/ }).click();
    await expect(presence).toHaveText('3 online · 1 ready · 2 needed for review');
    await expect(start).toBeHidden();
    await second.getByRole('button', { name: /I'm ready/ }).click();
    await expect(start).toBeVisible();

    await openBoard(late, boardId);
    await expect(presence).toHaveText('4 online · 2 ready · 3 needed for review');
    await expect(start).toBeHidden();
    await late.evaluate(() => window._connection.disconnect());
    await expect(late.locator('#participant-count')).toBeHidden();
    await expect(presence).toHaveText('3 online · 2 ready · 2 needed for review');

    await expect(page.locator('#ready-btn')).toHaveAttribute('aria-pressed', 'false');
    page.once('dialog', dialog => dialog.accept());
    await start.click();
    await expect(first.locator('#phase-chip')).toBeVisible();
    await expect(page.locator('#ready-count')).toBeHidden();
    await expect(start).toBeHidden();
  } finally {
    await Promise.all([first.close(), second.close(), late.close()]);
  }
});

test('keeps review progress and controls within 320px at capacity', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.routeWebSocket('**/ws', socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(raw);
      if (message.type === 'hello') {
        socket.send(JSON.stringify({ type: 'welcome', participantCount: 20, readyCount: 19 }));
      } else if (message.type === 'setReady') {
        socket.send(JSON.stringify({ type: 'participantsUpdate', participantCount: 20, readyCount: 20 }));
      }
    });
  });
  await openBoard(page);
  await page.getByRole('button', { name: /I'm ready/ }).click();
  await expect(page.locator('#participant-count')).toHaveText('20 online · 20 ready · 12 needed for review');
  await expect(page.getByRole('button', { name: 'Start Review' })).toBeVisible();
  for (const selector of ['.header-actions', '.quorum-banner']) {
    const bounds = await page.locator(selector).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  }
});

test('reaches quorum, freezes review, and exports ordered markdown', async ({ browser }) => {
  const boardId = uniqueBoardId('review');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  const card = { column: 'well', authorId: 'client-owner', rev: 1, isDeleted: false };
  const cards = [
    { ...card, id: 'card-0-b', text: 'Clear goals' },
    { ...card, id: 'card-0-a', text: 'Shared context' }
  ];
  const board = { version: 1, phase: 'forming', cards, votes: [] };
  await seedClient(ownerContext, { clientId: 'client-owner', boardId, board });
  await seedClient(peerContext, {
    clientId: 'client-peer', boardId, board: { ...board, cards: [...cards].reverse() }
  });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(owner, 2);

    const ownerCards = owner.locator('#well-cards .card-content');
    const peerCards = peer.locator('#well-cards .card-content');
    await expect(ownerCards).toHaveText(['Clear goals', 'Shared context']);
    await expect(peerCards).toHaveText(['Shared context', 'Clear goals']);

    await owner.locator('#card-input-text').fill('Ready to export');
    await owner.getByRole('button', { name: 'Add to Went well' }).click();
    await cardWithText(peer, 'Ready to export').getByTitle('Vote').click();
    await expect(cardWithText(owner, 'Ready to export').locator('.card-votes')).toHaveText('1');

    await owner.getByRole('button', { name: /I'm ready/ }).click();
    await peer.getByRole('button', { name: /I'm ready/ }).click();
    await expect(owner.locator('#quorum-banner-wrapper')).toHaveClass(/visible/);

    owner.on('dialog', dialog => dialog.accept());
    await owner.getByRole('button', { name: 'Start Review' }).click();
    await expect(peer.locator('#phase-chip')).toBeVisible();
    await expect(peer.locator('.card-input')).toBeHidden();
    const reviewOrder = ['Ready to export', 'Shared context', 'Clear goals'];
    await expect(ownerCards).toHaveText(reviewOrder);
    await expect(peerCards).toHaveText(reviewOrder);

    const downloadPromise = owner.waitForEvent('download');
    await owner.getByRole('button', { name: /Export Markdown/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${boardId}.md`);
    const markdown = await download.createReadStream();
    let content = '';
    for await (const chunk of markdown) content += chunk.toString();
    expect(content).toContain(`# ${boardId}`);
    expect(content).toContain('- Ready to export (1 vote)\n- Shared context (0 votes)\n- Clear goals (0 votes)');
    expect(content).toContain('## Delta\n\n_No cards._');
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('keeps the duplicate tab error accessible until a retry succeeds', async ({ context, browserName }) => {
  const boardId = uniqueBoardId('duplicate');
  await seedClient(context, { clientId: 'same-client' });
  const first = await context.newPage();
  const duplicate = await context.newPage();

  await openBoard(first, boardId);
  await duplicate.goto(`/board/${boardId}`);

  const overlay = duplicate.locator('#error-overlay');
  const board = duplicate.locator('#board-page');
  const status = duplicate.locator('#connection-status');
  const reconnect = duplicate.getByRole('button', { name: 'Reconnect' });

  await expect(duplicate.getByRole('main')).toHaveId('error-overlay');
  const heading = overlay.getByRole('heading', { name: 'Board already open' });
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAccessibleDescription(/Close the other tab/);
  await expect(reconnect).toBeEnabled();
  expect((await new AxeBuilder({ page: duplicate }).analyze()).violations).toEqual([]);

  // macOS WebKit skips buttons with plain Tab by default.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await duplicate.keyboard.press(tab);
  await expect(reconnect).toBeFocused();
  await duplicate.keyboard.press('Enter');
  await expect(overlay.getByRole('status')).toContainText('Could not reconnect');
  await expect(reconnect).toBeFocused();
  await expect(reconnect).toBeEnabled();
  await expect(overlay).toBeVisible();
  await expect(board).toBeHidden();
  await expect(status).toBeHidden();

  await first.goto('/');
  await duplicate.keyboard.press('Enter');
  await expect(status).toHaveAttribute('title', 'Connected and syncing changes');
  await expect(overlay).toBeHidden();
  await expect(status).toBeVisible();
  await expect(reconnect).toBeHidden();
  await expect(board).toBeVisible();
  await expect(board).toBeFocused();
});

test('explains a full board and announces a pending retry without moving focus', async ({ page }) => {
  let attempts = 0;
  await page.routeWebSocket('**/ws', socket => {
    attempts++;
    if (attempts === 1) {
      socket.send(JSON.stringify({ type: 'error', code: 'BOARD_FULL', message: 'Board is full' }));
      socket.close({ code: 1008, reason: 'Board is full' });
    }
  });
  await page.goto(`/board/${uniqueBoardId('full')}`);
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Board full' });
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAccessibleDescription(/Wait for someone to leave/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const retry = main.getByRole('button', { name: 'Reconnect' });
  await retry.press('Enter');
  await expect(main.getByRole('status')).toHaveText('Reconnecting...');
  await expect(retry).toBeDisabled();
  await expect(retry).toBeFocused();
});

test('keeps a pending edit when a rejected reconnect interrupts the editor', async ({ context, page }) => {
  const boardId = uniqueBoardId('retry-edit');
  await seedClient(context, { boardId, board: populatedBoard });
  await openBoard(page, boardId);
  await page.getByRole('button', { name: 'Edit card: Clear collaboration' }).press('Enter');
  const draft = page.getByRole('dialog').getByRole('textbox');
  await draft.fill('Unfinished edit');

  await page.evaluate(() => window._connection.disconnect());
  const other = await context.newPage();
  await openBoard(other, boardId);
  await page.evaluate(() => window._connection.reconnect());
  await expect(page.getByRole('heading', { name: 'Board already open' })).toBeFocused();
  await expect(page.locator('#edit-overlay')).toBeHidden();

  await other.goto('/');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('Unfinished edit');
  await draft.press('Escape');
  await expect(page.getByRole('button', { name: 'Edit card: Clear collaboration' })).toBeFocused();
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
    await owner.getByRole('button', { name: 'Add to Went well' }).click();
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
