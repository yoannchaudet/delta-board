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
    await expect(owner.locator('#next-topic-btn')).toBeHidden();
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

    await owner.getByRole('button', { name: 'Next topic' }).click();
    await expect(cardWithText(owner, 'Ready to export')).toBeFocused();
    await expect(owner.locator('#topic-position')).toHaveText('1 of 1');
    await expect(peer.locator('#topic-position')).toHaveText('0 of 1');
    await expect(peer.getByRole('button', { name: 'Next topic' })).toBeEnabled();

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

test('advances through visible review topics in rendered order by keyboard', async ({ browserName, context, page }) => {
  const boardId = uniqueBoardId('topics');
  const [well, delta] = populatedBoard.cards;
  await seedClient(context, {
    boardId,
    board: {
      ...populatedBoard,
      phase: 'reviewing',
      cards: [
        delta,
        { ...well, id: 'deleted', isDeleted: true },
        { ...well, id: 'unranked', text: 'No votes' },
        well
      ]
    }
  });
  await openBoard(page, boardId);

  const next = page.getByRole('button', { name: 'Next topic' });
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await next.focus();
  for (const [index, text] of [well.text, 'No votes', delta.text].entries()) {
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cardWithText(page, text)).toBeFocused();
    await expect(page.locator('.card[aria-current="step"]')).toContainText(text);
    await expect(page.locator('#topic-position')).toHaveText(`${index + 1} of 3`);
    if (index < 2) await page.keyboard.press(tab);
  }
  await expect(next).toBeDisabled();
});

test('disables topic navigation for an empty review', async ({ context, page }) => {
  const boardId = uniqueBoardId('empty-review');
  await seedClient(context, {
    boardId,
    board: { version: 1, phase: 'reviewing', cards: [], votes: [] }
  });
  await openBoard(page, boardId);
  await expect(page.locator('#topic-position')).toHaveText('No topics');
  await expect(page.getByRole('button', { name: 'Next topic' })).toBeDisabled();
});

test('restores focus only when sync removes the focused review topic', async ({ context, page }) => {
  const boardId = uniqueBoardId('topic-focus');
  const [well, delta] = populatedBoard.cards;
  const last = { ...delta, id: 'last', text: 'Last topic' };
  const board = { ...populatedBoard, phase: 'reviewing', cards: [well, delta, last] };
  await seedClient(context, { boardId, board });
  let socket;
  await page.routeWebSocket('**/ws', route => {
    socket = route;
    route.connectToServer();
  });
  await openBoard(page, boardId);

  async function syncDeletion(card) {
    const deleted = { ...card, rev: card.rev + 1, isDeleted: true };
    socket.send(JSON.stringify({ type: 'syncState', state: { ...board, cards: [deleted] } }));
    await expect(cardWithText(page, card.text)).toHaveCount(0);
  }

  const next = page.getByRole('button', { name: 'Next topic' });
  await next.press('Enter');
  await expect(cardWithText(page, well.text)).toBeFocused();
  await syncDeletion(well);
  await expect(next).toBeFocused();

  await next.press('Enter');
  const theme = page.locator('#theme-toggle');
  await theme.focus();
  await syncDeletion(delta);
  await expect(theme).toBeFocused();

  await next.press('Enter');
  await expect(cardWithText(page, last.text)).toBeFocused();
  await syncDeletion(last);
  await expect(next).toBeDisabled();
  await expect(page.getByRole('button', { name: /Export Markdown/ })).toBeFocused();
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
