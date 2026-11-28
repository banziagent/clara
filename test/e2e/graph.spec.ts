/**
 * The graph (D7): a sprint's tickets in the order they can be done in, what each waits for read
 * in words and followed with the arrow keys, the work chosen and kept in the address, and the
 * flight deck while an agent works. The sample board gets its dependencies here, so every other
 * view keeps the look its baselines have.
 */
import type { Page } from '@playwright/test';
import { type Board, expect, readyForRuns, seriousViolations, test, toasts } from './clara.js';

const go = (page: Page, hash: string) =>
  page.evaluate((next) => {
    location.hash = next;
  }, hash);

/** A ticket on the graph: the link that opens it. */
const node = (page: Page, id: string) => page.locator(`[data-node="${id}"] a`);

/** What the checkout sprint's work waits for, as its team would link it. */
function linkTheWork(board: Board): void {
  // Retrying a webhook needs the tokens, and refunds report through the webhooks.
  board.clara(['link', 'PAY-4', 'depends_on', 'PAY-3']);
  board.clara(['link', 'PAY-7', 'depends_on', 'PAY-4']);
  // Partial refunds wait for the 3DS spike, which is next sprint's.
  board.clara(['link', 'PAY-6', 'depends_on', 'PAY-9']);
  board.clara(['link', 'PAY-8', 'depends_on', 'PAY-5']);
}

test('the sprint is drawn in the order its work can be done, and read by keyboard', async ({
  page,
  board,
}) => {
  linkTheWork(board);
  await board.open(page, 'board');
  await page.keyboard.press('g');
  await page.keyboard.press('g');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Graph');
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  const progress = page.locator('.graph-progress');
  await expect(progress).toContainText('1 of 6 tickets done, 2 of 19 points.');
  // The forecast's day four in five futures beat, and the odds of the sprint's end. With one
  // ticket done, it says it is a rough guess.
  await expect(page.locator('.graph-outlook')).toHaveText(
    /^80% likely done by \w{3} \d{1,2} \w{3}( \d{4})?, \d{1,3}% by the sprint’s end, a rough guess from little done so far\.$/,
  );

  // Each ticket says where it is, and what its lines draw.
  await expect(node(page, 'PAY-7')).toContainText('Waiting for PAY-4');
  await expect(node(page, 'PAY-7')).toHaveAccessibleDescription('Waits for PAY-4.');
  await expect(node(page, 'PAY-4')).toHaveAccessibleDescription(
    'Waits for PAY-3. PAY-7 waits for it.',
  );
  await expect(node(page, 'PAY-6')).toContainText('Blocked');
  await expect(node(page, 'PAY-9')).toContainText('Outside this sprint');
  await expect(node(page, 'PAY-5')).toContainText('Done');
  await expect(page.locator('.graph-edge')).toHaveCount(4);
  // Work flows left to right: each ticket right of what it waits for.
  const left = async (id: string) => (await node(page, id).boundingBox())?.x ?? Number.NaN;
  expect(await left('PAY-3')).toBeLessThan(await left('PAY-4'));
  expect(await left('PAY-4')).toBeLessThan(await left('PAY-7'));
  expect(await seriousViolations(page), 'the graph').toEqual([]);

  // The arrow keys follow the lines, and the lines of the ticket in focus are drawn stronger.
  await node(page, 'PAY-7').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(node(page, 'PAY-4')).toBeFocused();
  await expect(page.locator('.graph-edge-near')).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(node(page, 'PAY-3')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(node(page, 'PAY-4')).toBeFocused();
  await page.keyboard.press('End');
  await expect(node(page, 'PAY-7')).toBeFocused();

  // A ticket opens over the graph, and closing it comes back.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: /PAY-7/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/graph$/);

  // Another sprint or an epic is chosen, kept in the address.
  await page.getByRole('button', { name: 'S1: show another sprint or epic' }).click();
  await page.getByRole('option', { name: 'PAY-2 Refunds' }).click();
  await expect(page).toHaveURL(/#\/graph\?epic=PAY-2$/);
  await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible();
  await expect(progress).toContainText('0 of 3 tickets done, 0 of 8 points.');
  // An epic has no end date, so only its day; nothing in it is done, so it is a rough guess.
  await expect(page.locator('.graph-outlook')).toHaveText(
    /^80% likely done by \w{3} \d{1,2} \w{3}( \d{4})?, a rough guess from little done so far\.$/,
  );
  await expect(node(page, 'PAY-4')).toContainText('Outside this epic');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible();

  // Work that is not there says so, and how to get back.
  await go(page, '#/graph?sprint=S9');
  await expect(page.getByText('There is no sprint S9.')).toBeVisible();
  await page.getByRole('link', { name: 'Show the current work' }).click();
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  await go(page, '#/graph?sprint=S2');
  await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible();
  await expect(node(page, 'PAY-9')).toContainText('Ready');
});

test('while an agent works, its ticket lights up with its time and spend', async ({
  page,
  board,
}) => {
  // A real run starts node three times over (Clara, the agent, Clara's MCP server).
  test.setTimeout(120_000);
  readyForRuns(board);
  // The fake agent asks a permission first, so the run is going until a person answers.
  const run = board.start('PAY-7', 'permission');
  await board.open(page, 'graph');
  const ticket = node(page, 'PAY-7');
  await expect(ticket).toContainText(/claude, (under a minute|1 min), \$0\.\d\d/, {
    timeout: 60_000,
  });
  await expect(ticket).toHaveClass(/graph-node-going/);
  await expect(page.locator('.graph-going')).toHaveText(/^An agent working, \$0\.\d\d so far$/);
  expect(await seriousViolations(page), 'the flight deck').toEqual([]);

  await go(page, '#/needs');
  const ask = page.locator('.ask').filter({ hasText: 'PAY-7' });
  await ask.getByRole('button', { name: 'Allow' }).click();
  await expect(toasts(page)).toContainText('Allowed claude on PAY-7.');
  const ended = await run;
  expect(ended.code, ended.out).toBe(0);

  // Handed in: the ticket waits for review, and nothing is going.
  await go(page, '#/graph');
  await expect(node(page, 'PAY-7')).toContainText('In review');
  await expect(page.locator('.graph-going')).toHaveCount(0);
});
