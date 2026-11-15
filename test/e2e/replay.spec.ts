/**
 * Replay (D7, D11): the activity view's scrubber shows the board at any moment the feed holds,
 * rebuilt from the log. M6's proof is that the replay equals the history: after each change made
 * here, the board as `clara list` had it is recorded, and the scrubber, stepped back over those
 * changes, shows each one exactly.
 */
import type { Page } from '@playwright/test';
import { type Board, expect, seriousViolations, test } from './clara.js';

/** Each ticket's status, by id. */
type Statuses = Record<string, string>;

/** The board as it is now, as `clara list` gives it. */
function listed(board: Board): Statuses {
  const { tickets } = JSON.parse(board.clara(['list', '--json'])) as {
    tickets: { id: string; status: string }[];
  };
  return Object.fromEntries(tickets.map((ticket) => [ticket.id, ticket.status]));
}

/** The past board the page shows: each ticket's status, by the column it is in. */
function shown(page: Page): Promise<Statuses> {
  return page.locator('.replay-board:not([aria-busy])').evaluate((board) => {
    const statuses: Statuses = {};
    for (const column of board.querySelectorAll('.replay-column')) {
      const status = column.querySelector('h3')?.id.replace(/^replay-/, '') ?? '';
      for (const link of column.querySelectorAll('.replay-ticket-id')) {
        statuses[link.textContent ?? ''] = status;
      }
    }
    return statuses;
  });
}

/**
 * Waits for the next whole second. The log keeps time to the second, so a change made after it
 * is a moment of its own, apart from what was done before.
 */
async function nextSecond(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 1050 - (Date.now() % 1000)));
}

test('the replay shows the board as it was after each change', async ({ page, board }) => {
  const history: Statuses[] = [listed(board)];
  await nextSecond();
  board.clara(['claim', 'PAY-7'], 'bharat');
  history.push(listed(board));
  await nextSecond();
  board.clara(['move', 'PAY-4', 'done']);
  history.push(listed(board));
  await nextSecond();
  board.clara(['move', 'PAY-12', 'todo']);
  history.push(listed(board));
  // Three different boards, or the comparisons below would prove less than they say.
  expect(new Set(history.map((each) => JSON.stringify(each))).size).toBe(4);

  await board.open(page, 'activity');
  await expect(page.locator('.activity-list')).toContainText('bharat');
  await page.getByRole('button', { name: 'Replay' }).click();

  // It opens on the newest change, with the keyboard on the scrubber.
  const slider = page.getByRole('slider', { name: 'Moment' });
  await expect(slider).toBeFocused();
  await expect(page.getByRole('heading', { name: /^The board at / })).toBeVisible();
  const position = page.locator('.replay-position');
  await expect(position).toHaveText(/^Change (\d+) of \1\.$/);
  const stops = Number((await position.textContent())?.match(/of (\d+)/)?.[1]);
  await expect.poll(() => shown(page)).toEqual(history[3]);
  await expect(page.getByRole('button', { name: 'Later change' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );

  // Back a change at a time, each board exactly as `clara list` had it then.
  const moments: string[] = [];
  for (const step of [2, 1, 0]) {
    await page.keyboard.press('ArrowLeft');
    await expect(position).toHaveText(`Change ${stops - 3 + step} of ${stops}.`);
    await expect.poll(() => shown(page)).toEqual(history[step]);
    moments[step] = new URL(page.url()).hash.replace(/^#\/activity\?at=/, '');
  }
  // The moment is in the address, written as the log wrote it.
  expect(moments[1]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
  // What was done at a moment is listed, and the tickets it touched are marked.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.replay-changes')).toContainText('claimed');
  await expect(page.locator('.replay-changes')).toContainText('PAY-7');
  const claimed = page.locator('.replay-ticket', { hasText: 'PAY-7' });
  await expect(claimed).toContainText('Changed');
  await expect(page.locator('.replay-ticket', { hasText: 'PAY-12' })).not.toContainText('Changed');

  // The first and the newest are a key away; the buttons say where they stop.
  await page.keyboard.press('Home');
  await expect(position).toHaveText(`Change 1 of ${stops}.`);
  await expect(page.getByRole('button', { name: 'Earlier change' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('End');
  await expect(position).toHaveText(`Change ${stops} of ${stops}.`);
  await expect.poll(() => shown(page)).toEqual(history[3]);

  // Play runs on to the newest change and stops there.
  await page.getByRole('button', { name: 'Earlier change' }).click();
  await expect.poll(() => shown(page)).toEqual(history[2]);
  await page.getByRole('button', { name: 'Play' }).click();
  // Each step is not read out over the last while it plays; where it stops is said once.
  await expect(position).toHaveAttribute('aria-live', 'off');
  await expect(position).toHaveText(`Change ${stops} of ${stops}.`);
  await expect.poll(() => shown(page)).toEqual(history[3]);
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(position).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('.visually-hidden[aria-live="polite"]')).toHaveText(
    `Change ${stops} of ${stops}.`,
  );
  // From the newest, it starts again from the first, and Pause holds it where it is.
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  const held = await position.textContent();
  expect(held).toMatch(/^Change [1-3] of/);
  await page.waitForTimeout(1200);
  await expect(position).toHaveText(held ?? '');

  expect(await seriousViolations(page), 'the replay').toEqual([]);

  // A past board can be linked: the same address shows the same board.
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#/activity?at=${moments[1]}`);
  await expect.poll(() => shown(page)).toEqual(history[1]);
  await page.reload();
  await expect.poll(() => shown(page)).toEqual(history[1]);
  // A ticket opens over it, and closing it comes back to the same moment.
  await page.locator('.replay-ticket-id', { hasText: 'PAY-7' }).click();
  await expect(page.getByRole('complementary', { name: /PAY-7/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`#/activity\\?at=${moments[1]?.replace(/\+/g, '\\+')}$`));

  // Back to now: the feed again, with the keyboard where the replay was opened.
  await page.getByRole('button', { name: 'Back to now' }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(page.locator('.activity-list')).toContainText('bharat');
  await expect(page.getByRole('button', { name: 'Replay' })).toBeFocused();
});

test('a link that names no moment says what one is', async ({ page, board }) => {
  await board.open(page, 'activity?at=yesterday');
  await expect(page.getByText('That link names no moment.')).toBeVisible();
  await expect(page.getByText('A moment is a day, such as 2026-11-12')).toBeVisible();
  await page.getByRole('button', { name: 'Back to now' }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible();
});

test('before the first change, the board is empty and says so', async ({ page, board }) => {
  await board.open(page, 'activity?at=2000-01-01');
  await expect(page.locator('.replay-position')).toHaveText('Before the first change.');
  await expect(page.locator('.replay-none')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Earlier change' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  // The next change is the first, by the button or by the scrubber's key.
  await page.getByRole('button', { name: 'Later change' }).click();
  await expect(page.locator('.replay-position')).toHaveText(/^Change 1 of \d+\.$/);
  await board.open(page, 'activity?at=2000-01-01');
  await expect(page.locator('.replay-position')).toHaveText('Before the first change.');
  await page.getByRole('slider', { name: 'Moment' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.replay-position')).toHaveText(/^Change 1 of \d+\.$/);
});
