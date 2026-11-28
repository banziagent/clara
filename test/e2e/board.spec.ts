/**
 * The board: adding a ticket, from a template too, moving one by pointer and by keyboard, the fade at an edge with
 * columns past it, a change made in a terminal arriving on the open page without a
 * reload, without losing words being typed, and a new link opening a tab that held an old key.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { card, column, expect, test, ticketOnDisk, toasts } from './clara.js';

test('a ticket added from the board is on the board and on disk', async ({ page, board }) => {
  await board.open(page, 'board');
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog', { name: 'New ticket' });
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await dialog.getByLabel('Title').fill('Send a receipt by email');
  await dialog.getByRole('button', { name: 'Add ticket' }).click();
  await expect(dialog).toBeHidden();
  await expect(toasts(page)).toContainText('Added PAY-13.');
  await expect(column(page, 'todo').locator('[data-card-face="PAY-13"]')).toContainText(
    'Send a receipt by email',
  );
  expect(ticketOnDisk(board, 'PAY-13')).toMatchObject({
    title: 'Send a receipt by email',
    status: 'todo',
  });
});

test('a ticket added from a template starts with its type, priority and sections', async ({
  page,
  board,
}) => {
  // A board with no templates shows no template field.
  await board.open(page, 'board');
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog', { name: 'New ticket' });
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await expect(dialog.getByLabel('Template')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  mkdirSync(join(board.dir, '.clara', 'templates'), { recursive: true });
  writeFileSync(
    join(board.dir, '.clara', 'templates', 'bug.md'),
    '---\ntype: bug\npriority: p1\nlabels: [triage]\n---\n\nWhat goes wrong.\n\n## Steps to reproduce\n\nOpen the page.\n',
  );
  await page.keyboard.press('c');
  await dialog.getByLabel('Title').fill('Receipts arrive twice');
  await dialog.getByLabel('Template').selectOption('bug');
  await expect(dialog.getByLabel('Type')).toHaveValue('bug');
  await expect(dialog.getByLabel('Priority')).toHaveValue('p1');
  // The person can still change what the template filled in.
  await dialog.getByLabel('Priority').selectOption('p0');
  await dialog.getByRole('button', { name: 'Add ticket' }).click();
  await expect(dialog).toBeHidden();
  await expect(toasts(page)).toContainText('Added PAY-13.');
  expect(ticketOnDisk(board, 'PAY-13')).toMatchObject({
    title: 'Receipts arrive twice',
    type: 'bug',
    priority: 'p0',
    labels: ['triage'],
  });
  expect(board.clara(['show', 'PAY-13'])).toContain('Steps to reproduce');
});

test('a card dragged to another column moves there, and on disk', async ({ page, board }) => {
  await board.open(page, 'board');
  const from = card(page, 'PAY-7');
  const to = column(page, 'in_progress');
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (start === null || end === null) throw new Error('The card or the column is not on screen.');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // A few steps, as a hand would, so the board sees a drag and not a click.
  await page.mouse.move(start.x + start.width / 2 + 20, start.y + start.height / 2, { steps: 4 });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height - 40, { steps: 12 });
  await page.mouse.up();

  await expect(to.locator('[data-card-face="PAY-7"]')).toBeVisible();
  await expect.poll(() => ticketOnDisk(board, 'PAY-7').status).toBe('in_progress');
});

test('a card carried by keyboard moves, and Escape puts one back', async ({ page, board }) => {
  await board.open(page, 'board');
  const face = card(page, 'PAY-9');
  await face.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(column(page, 'in_progress').locator('[data-card-face="PAY-9"]')).toBeFocused();
  await expect.poll(() => ticketOnDisk(board, 'PAY-9').status).toBe('in_progress');

  // Picked up, carried, then put back: nothing moves.
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(column(page, 'in_progress').locator('[data-card-face="PAY-9"]')).toBeVisible();
  expect(ticketOnDisk(board, 'PAY-9').status).toBe('in_progress');
});

test('a change made in a terminal reaches the open page within a second', async ({
  page,
  board,
}) => {
  await board.open(page, 'board');
  await expect(column(page, 'todo').locator('[data-card-face="PAY-7"]')).toBeVisible();
  board.clara(['move', 'PAY-7', 'done', '--quiet']);
  await expect(column(page, 'done').locator('[data-card-face="PAY-7"]')).toBeVisible({
    timeout: 1_000,
  });

  board.clara(['add', 'Accept bank transfers', '--status', 'backlog', '--quiet']);
  await expect(column(page, 'backlog').locator('[data-card-face="PAY-13"]')).toContainText(
    'Accept bank transfers',
    { timeout: 1_000 },
  );
});

test('words being typed on a ticket survive a change to it from elsewhere', async ({
  page,
  board,
}) => {
  await board.open(page, 'ticket/PAY-4');
  const comment = page.getByLabel('Comment on PAY-4');
  await comment.fill('Backoff doubles up to five minutes');
  board.clara(['edit', 'PAY-4', '--add-labels', 'reliability', '--quiet']);
  await expect(page.getByRole('complementary', { name: /PAY-4/ })).toContainText('reliability');
  await expect(comment).toHaveValue('Backoff doubles up to five minutes');
});

test('words typed while a comment sends stay in the box, and only they', async ({
  page,
  board,
}) => {
  // Regression: a sent comment emptied the box when its answer came, taking with it
  // whatever had been typed while it was on its way.
  await board.open(page, 'ticket/PAY-4');
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked: () => void = () => {};
  const sending = new Promise<void>((resolve) => {
    asked = resolve;
  });
  await page.route('**/api/ops/ticket.comment', async (route) => {
    asked();
    await held;
    await route.continue();
  });
  const comment = page.getByLabel('Comment on PAY-4');
  await comment.fill('Backoff doubles up to five minutes.');
  await comment.press('ControlOrMeta+Enter');
  await sending;
  await comment.pressSequentially(' Jitter too?');
  release();
  await expect(toasts(page)).toContainText('Commented on PAY-4.');
  await expect(comment).toHaveValue('Jitter too?');
  const log = board.clara(['log', 'PAY-4']);
  expect(log).toContain('Backoff doubles up to five minutes.');
  expect(log).not.toContain('Jitter');
});

test('a refusal is said at once, and a change done waits its turn', async ({ page, board }) => {
  // Regression: every toast was in one polite region, so a screen reader finished whatever
  // it was saying before it told of a refusal.
  await board.open(page, 'ticket/PAY-4');
  await page.route('**/api/ops/ticket.comment', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: { code: 'CONFLICT', message: 'Someone else changed PAY-4.', hint: 'Try again.' },
      }),
    }),
  );
  const comment = page.getByLabel('Comment on PAY-4');
  await comment.fill('Backoff doubles up to five minutes.');
  await comment.press('ControlOrMeta+Enter');
  const assertive = toasts(page).locator('[aria-live="assertive"]');
  await expect(assertive).toContainText('Someone else changed PAY-4.');
  await expect(comment).toHaveValue('Backoff doubles up to five minutes.');

  await page.unroute('**/api/ops/ticket.comment');
  await comment.press('ControlOrMeta+Enter');
  const polite = toasts(page).locator('[aria-live="polite"]');
  await expect(polite).toContainText('Commented on PAY-4.');
  await expect(assertive).not.toContainText('Commented');
});

test('an edge with columns past it fades, and the fade follows a scroll', async ({
  page,
  board,
}) => {
  // The six columns share 1440 between them; at 900 they reach their least width, and In
  // review and Done are past the end.
  await page.setViewportSize({ width: 900, height: 900 });
  await board.open(page, 'board');
  const scroller = page.locator('.board-scroll');
  await expect(scroller).toHaveAttribute('data-more', 'end');
  const masked = () => scroller.evaluate((element) => getComputedStyle(element).maskImage);
  expect(await masked()).toContain('linear-gradient');

  await scroller.evaluate((element) => element.scrollBy({ left: 200 }));
  await expect(scroller).toHaveAttribute('data-more', 'start end');
  await scroller.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
  await expect(scroller).toHaveAttribute('data-more', 'start');
  await expect(page.locator('.column-head').filter({ hasText: 'Done' })).toBeInViewport();

  // Room for every column: nothing past either edge, and nothing fades.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(scroller).not.toHaveAttribute('data-more');
  expect(await masked()).toBe('none');
});

test('a new link pasted into a tab that holds an old key opens the board', async ({
  page,
  board,
}) => {
  await board.open(page, 'board');
  // The server started again with a new key: what this browser kept no longer opens the board.
  await page.evaluate(() => localStorage.setItem('clara.key', 'an-old-key-from-before'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This page needs its key' })).toBeVisible();

  // Pasting the link changes only what follows `#`, which a browser does not load again.
  await page.evaluate((link) => {
    location.hash = new URL(link).hash;
  }, board.link);
  await expect(page.locator('.connection-live')).toBeAttached();
  await expect(page).toHaveURL(/#\/board$/);
});
