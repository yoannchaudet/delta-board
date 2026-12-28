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

async function exportMarkdown(page, boardId) {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export Markdown/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`${boardId}.md`);
  const markdown = await download.createReadStream();
  let content = '';
  for await (const chunk of markdown) content += chunk.toString();
  return content;
}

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

    const content = await exportMarkdown(owner, boardId);
    expect(content).toContain(`# ${boardId}`);
    expect(content).toContain('- Ready to export (1 vote)');
    expect(content).toContain('## Delta\n\n_No cards._');
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('keeps the review and export frozen when a late participant submits before sync', async ({ browser }) => {
  const boardId = uniqueBoardId('late-review');
  const ownerContext = await browser.newContext();
  const lateContext = await browser.newContext();
  await seedClient(ownerContext, { boardId, board: { ...populatedBoard, phase: 'reviewing' } });
  await seedClient(lateContext, { clientId: 'client-late' });
  const owner = await ownerContext.newPage();
  const late = await lateContext.newPage();

  try {
    await openBoard(owner, boardId);
    const before = await exportMarkdown(owner, boardId);

    // Deliver the review only after the joiner's local submission.
    let releaseReview;
    const submitted = new Promise(resolve => { releaseReview = resolve; });
    await late.routeWebSocket('**/ws', socket => {
      const server = socket.connectToServer();
      server.onMessage(async message => {
        if (JSON.parse(message).type === 'syncState') await submitted;
        socket.send(message);
      });
    });
    await openBoard(late, boardId);
    await late.locator('#card-input-text').fill('Submitted during sync');
    await late.getByRole('button', { name: /Add to Delta/ }).click();
    await expect(cardWithText(late, 'Submitted during sync')).toBeVisible();
    releaseReview();

    await expect(late.locator('#phase-chip')).toBeVisible();
    for (const page of [late, owner]) {
      await expect(cardWithText(page, 'Submitted during sync')).toHaveCount(0);
      await expect(cardWithText(page, 'Clear collaboration').locator('.card-votes')).toHaveText('1');
      expect(await exportMarkdown(page, boardId)).toBe(before);
    }
  } finally {
    await ownerContext.close();
    await lateContext.close();
  }
});

test('exports the same review when the phase changes during a join', async ({ browser }) => {
  const boardId = uniqueBoardId('review-transition');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  await seedClient(ownerContext, { boardId, board: populatedBoard });
  await seedClient(peerContext, {
    boardId,
    clientId: 'client-peer',
    board: {
      ...populatedBoard,
      cards: [populatedBoard.cards[0], { ...populatedBoard.cards[1], rev: 2, text: 'Offline edit' }],
      votes: [{ ...populatedBoard.votes[0], rev: 2, isDeleted: true }]
    }
  });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    // Keep the peer's join window open until the starter changes the phase.
    await peer.clock.install();
    await peer.clock.pauseAt(new Date(Date.now() + 1000));
    await openBoard(peer, boardId);
    await expect(cardWithText(peer, 'Offline edit')).toBeVisible();
    await owner.getByRole('button', { name: /I'm ready/ }).click();
    await peer.getByRole('button', { name: /I'm ready/ }).click();
    owner.once('dialog', dialog => dialog.accept());
    await owner.getByRole('button', { name: 'Start Review' }).click();
    await expect(peer.locator('#phase-chip')).toBeVisible();
    await peer.clock.runFor(2100);

    const reviewed = await exportMarkdown(owner, boardId);
    expect(reviewed).toContain('- Clear collaboration (1 vote)');
    expect(reviewed).toContain('- Shorten the feedback loop (0 votes)');
    expect(await exportMarkdown(peer, boardId)).toBe(reviewed);
  } finally {
    await ownerContext.close();
    await peerContext.close();
  }
});

test('reconnects to the frozen review instead of publishing an offline vote change', async ({ browser }) => {
  const boardId = uniqueBoardId('reconnect-review');
  const ownerContext = await browser.newContext();
  const peerContext = await browser.newContext();
  await seedClient(ownerContext, { boardId, board: populatedBoard });
  await seedClient(peerContext, { boardId, board: populatedBoard, clientId: 'client-peer' });
  const owner = await ownerContext.newPage();
  const peer = await peerContext.newPage();

  try {
    await openBoard(owner, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(owner, 2);
    await peer.evaluate(() => window._connection.disconnect());
    await waitForParticipants(owner, 1);
    await peer.getByTitle('Remove vote').click();
    await expect(cardWithText(peer, 'Clear collaboration').locator('.card-votes')).toHaveText('0');

    await owner.getByRole('button', { name: /I'm ready/ }).click();
    owner.once('dialog', dialog => dialog.accept());
    await owner.getByRole('button', { name: 'Start Review' }).click();
    const before = await exportMarkdown(owner, boardId);
    await peer.getByRole('button', { name: 'Reconnect' }).click();
    await expect(peer.locator('#phase-chip')).toBeVisible();
    await expect(cardWithText(peer, 'Clear collaboration').locator('.card-votes')).toHaveText('1');
    expect(await exportMarkdown(peer, boardId)).toBe(before);
    expect(await exportMarkdown(owner, boardId)).toBe(before);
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
