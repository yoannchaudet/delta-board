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

test('jumps between stacked columns and opens the latest local card on request', async ({
  context, page, viewport
}) => {
  test.skip(viewport.width > 768, 'Column links are for stacked layouts.');
  const boardId = uniqueBoardId('columns');
  const cards = Array.from({ length: 24 }, (_, index) => ({
    ...populatedBoard.cards[index % 2],
    id: `card-${index}`,
    text: `Thought ${index}`
  }));
  await seedClient(context, { boardId, board: { ...populatedBoard, cards, votes: [] } });
  await openBoard(page, boardId);

  const nav = page.getByRole('navigation', { name: 'Board columns' });
  const well = nav.getByRole('link', { name: 'What Went Well (12)' });
  const delta = nav.getByRole('link', { name: 'Delta (12)' });
  const view = page.getByRole('link', { name: 'View added card' });
  await expect(view).toBeHidden();
  await delta.click();
  const heading = page.getByRole('heading', { name: 'Delta', exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(nav).toBeInViewport();
  const bar = await nav.boundingBox();
  expect((await heading.boundingBox()).y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await well.press('Enter');
  await expect(page.getByRole('heading', { name: 'What Went Well' })).toBeFocused();

  const input = page.locator('#card-input-text');
  await input.fill('First addition');
  await input.press('ControlOrMeta+Enter');
  await expect(nav.getByRole('link', { name: 'What Went Well (13)' })).toBeVisible();
  await input.fill('Latest addition');
  await page.getByRole('button', { name: /Add to Delta/ }).click();
  const latest = cardWithText(page, 'Latest addition');
  await expect(nav.getByRole('link', { name: 'Delta (13)' })).toBeVisible();
  await expect(input).toBeInViewport();
  await expect(latest).not.toBeInViewport();
  await view.click();
  await expect(latest).toBeFocused();
  await expect(latest).toBeInViewport();

  page.once('dialog', dialog => dialog.accept());
  await latest.getByRole('button', { name: /Delete card/ }).click();
  await expect(delta).toBeVisible();
  await expect(view).toBeHidden();
});

test('keeps focus and scroll position after a peer votes on the viewed card', async ({
  browser, context, page, viewport
}) => {
  test.skip(viewport.width > 768, 'View added card is for stacked layouts.');
  const boardId = uniqueBoardId('card-focus');
  const cards = Array.from({ length: 10 }, (_, index) => ({
    ...populatedBoard.cards[0], id: `well-${index}`
  }));
  await seedClient(context, { boardId, board: { ...populatedBoard, cards, votes: [] } });
  const peerContext = await browser.newContext();
  try {
    const peer = await peerContext.newPage();
    await openBoard(page, boardId);
    await openBoard(peer, boardId);
    await waitForParticipants(page, 2);
    await page.locator('#card-input-text').fill('Keep focus here');
    await page.getByRole('button', { name: /Add to Delta/ }).click();
    const card = cardWithText(page, 'Keep focus here');
    await page.getByRole('link', { name: 'View added card' }).click();
    await expect(card).toBeFocused();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(card).not.toBeInViewport();

    await cardWithText(peer, 'Keep focus here').getByTitle('Vote').click();
    await expect(card.locator('.card-votes')).toHaveText('1');
    await expect(card).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    await peerContext.close();
  }
});

test('keeps column links in review only while columns are stacked', async ({ context, page }) => {
  const boardId = uniqueBoardId('columns-review');
  await seedClient(context, { boardId, board: { ...populatedBoard, phase: 'reviewing' } });
  await openBoard(page, boardId);
  const nav = page.getByRole('navigation', { name: 'Board columns' });
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(nav.getByRole('link', { name: 'Delta (1)' })).toBeVisible();
  await page.setViewportSize({ width: 769, height: 900 });
  await expect(nav).toBeHidden();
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
