/**
 * An agent's run as the page shows it (D7, D8, D9): the question it asks, allowed from "needs
 * you"; its log on the runs view; and its work in the review room, approved and merged. The run
 * is a real one: `clara start` with the real Claude Code adapter and conductor, and E1's fake
 * agent where `claude` would be, so nothing is spent and nothing leaves this machine.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, seriousViolations, test, ticketOnDisk, toasts } from './clara.js';

/** The board's one check, which the run must pass to be handed in. */
const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

const go = (page: import('@playwright/test').Page, hash: string) =>
  page.evaluate((next) => {
    location.hash = next;
  }, hash);

test('an agent asks, a person allows it from the page, and approves what it hands in', async ({
  board,
  page,
}) => {
  // A real run starts node three times over (Clara, the agent, Clara's MCP server).
  test.setTimeout(120_000);
  writeFileSync(join(board.dir, 'check.mjs'), CHECK);
  board.git(['add', 'check.mjs']);
  board.git(['commit', '-q', '-m', 'Check the work']);
  board.clara(['config', 'routing', JSON.stringify([{ agent: 'claude' }])]);
  board.clara([
    'config',
    'checks',
    JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
  ]);
  board.clara(['trust', '--yes']);
  // The seed board merges approved work on this machine (conductor.on_approve).
  const run = board.start('PAY-7', 'permission');

  // The question waits first in "needs you", with what the agent wants to run as plain text.
  await board.open(page, 'needs');
  const ask = page.locator('.ask').filter({ hasText: 'PAY-7' });
  await expect(ask).toContainText('asks to use Bash', { timeout: 60_000 });
  await expect(ask.locator('.ask-what')).toHaveText(
    'Bash: curl -s https://example.com/schema.json',
  );
  expect(await seriousViolations(page)).toEqual([]);
  await ask.getByRole('button', { name: 'Allow' }).click();
  await expect(toasts(page)).toContainText('Allowed claude on PAY-7.');
  await expect(ask).toHaveCount(0);
  const ended = await run;
  expect(ended.code, ended.out).toBe(0);

  // The runs view has the run, handed in, and its log says what the agent did.
  await go(page, '#/runs');
  const row = page.locator('.run-row').filter({ hasText: 'PAY-7' });
  await expect(row).toContainText('Handed in');
  await row.getByRole('link').click();
  await expect(page).toHaveURL(/#\/runs\?run=/);
  await expect(page.locator('#run-detail-title')).toContainText('Handed in PAY-7');
  const log = page.getByRole('log');
  await expect(log).toContainText('curl -s https://example.com/schema.json');
  await expect(log).toContainText('Working on PAY-7.');
  expect(await seriousViolations(page)).toEqual([]);

  // From "needs you", the work waiting for review opens in the review room.
  await go(page, '#/needs');
  const review = page.locator('.need').filter({ hasText: 'PAY-7' });
  await review.getByRole('link', { name: 'Changes and checks' }).click();
  await expect(page).toHaveURL(/#\/review\?ticket=PAY-7$/);
  const room = page.locator('.room');
  await expect(room.getByRole('heading', { level: 2 })).toContainText('PAY-7');
  await expect(room.locator('.diff-path')).toHaveText(['work/PAY-7.txt']);
  await expect(room.locator('.diff-add')).toContainText(['done in call 1']);
  await expect(room.locator('section[aria-labelledby="room-checks"]')).toContainText('test');
  expect(await seriousViolations(page)).toEqual([]);

  await room.getByRole('button', { name: 'Approve' }).click();
  await expect(toasts(page)).toContainText('Approved PAY-7 and merged it into main.');
  expect(board.git(['log', '--format=%s', '-n', '5', 'main'])).toContain('PAY-7');
  expect(ticketOnDisk(board, 'PAY-7').status).toBe('done');
});
