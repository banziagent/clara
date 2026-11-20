/**
 * The settings `clara work` reads, changed from the page: which agent takes a ticket, the
 * commands that set up a run's worktree, its limits, and what happens to approved work. Each
 * change is read back from `.clara/config.json`, as a teammate in the same folder would see it,
 * and trusting a command stays with the terminal.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Board, expect, test, toasts } from './clara.js';

const settingsOnDisk = (board: Board) =>
  JSON.parse(readFileSync(join(board.dir, '.clara', 'config.json'), 'utf8')) as {
    routing: unknown[];
    conductor: { setup: string[]; on_approve: string; max_parallel: number };
  };

test('routing rules are added, refused when a query does not parse, moved and removed', async ({
  page,
  board,
}) => {
  await board.open(page, 'settings');
  const routing = page.getByRole('region', { name: 'Routing' });
  await expect(routing).toContainText('No rules yet');
  const form = routing.getByRole('form', { name: 'Add a rule' });
  const query = form.getByLabel('Tickets that match');

  await query.fill('label:docs');
  await form.getByLabel('Go to agent').fill('codex');
  await form.getByRole('button', { name: 'Add the rule' }).click();
  await expect(toasts(page)).toContainText('Added a rule for agent:codex.');
  await expect(query).toHaveValue('');

  // The board refuses a query it cannot read, and the form keeps what was typed to fix it.
  await query.fill('status:(');
  await form.getByLabel('Go to agent').fill('claude');
  await form.getByRole('button', { name: 'Add the rule' }).click();
  await expect(toasts(page)).toContainText('Routing rule 2');
  await expect(query).toHaveValue('status:(');
  expect(settingsOnDisk(board).routing).toHaveLength(1);

  await query.fill('');
  await form.getByLabel('Model').fill('opus');
  await form.getByRole('button', { name: 'Add the rule' }).click();
  const rules = routing.getByRole('listitem');
  await expect(rules).toHaveText([/label:docs\s*codex/, /Every ticket\s*claude\s*opus/]);

  await routing.getByRole('button', { name: 'Move up rule 2, for agent:claude' }).click();
  await expect(rules.first()).toContainText('Every ticket');
  expect(settingsOnDisk(board).routing).toEqual([
    { agent: 'claude', model: 'opus' },
    { when: 'label:docs', agent: 'codex' },
  ]);

  await routing.getByRole('button', { name: 'Remove rule 2, for agent:codex' }).click();
  await expect(toasts(page)).toContainText('Removed the rule for agent:codex.');
  await expect(rules).toHaveCount(1);
  expect(settingsOnDisk(board).routing).toEqual([{ agent: 'claude', model: 'opus' }]);
});

test('setup commands, limits and what approved work does are set here; trust is not', async ({
  page,
  board,
}) => {
  await board.open(page, 'settings');
  const runs = page.getByRole('region', { name: 'Agent runs' });

  // The board lands approved work by merging it on this machine; a pull request is chosen.
  await expect(runs.getByRole('radio', { name: /Merge it on this machine/ })).toBeChecked();
  await runs.getByRole('radio', { name: /Open a pull request/ }).check();
  await expect(toasts(page)).toContainText('Approved work: open a pull request.');
  expect(settingsOnDisk(board).conductor.on_approve).toBe('pr');

  await expect(runs).toContainText('No setup commands.');
  const add = runs.getByLabel('Add a setup command');
  await add.fill('npm ci');
  await add.press('Enter');
  await expect(toasts(page)).toContainText('Added the setup command npm ci.');
  await add.fill('npm run build');
  await add.press('Enter');
  await expect(runs.getByLabel('Setup command 2')).toHaveValue('npm run build');

  const first = runs.getByLabel('Setup command 1');
  await first.fill('npm ci --ignore-scripts');
  await first.press('Enter');
  await expect
    .poll(() => settingsOnDisk(board).conductor.setup)
    .toEqual(['npm ci --ignore-scripts', 'npm run build']);
  await runs.getByRole('button', { name: 'Remove the setup command npm run build' }).click();
  await expect(toasts(page)).toContainText('Removed the setup command npm run build.');
  expect(settingsOnDisk(board).conductor.setup).toEqual(['npm ci --ignore-scripts']);

  // The page says a command it changed is asked about again in a terminal, and it is.
  await expect(runs).toContainText('Nothing on this page can trust a command.');
  expect(board.clara(['trust'])).toContain('npm ci --ignore-scripts');

  const parallel = runs.getByLabel('Runs at once');
  await parallel.fill('5');
  await parallel.press('Enter');
  await expect.poll(() => settingsOnDisk(board).conductor.max_parallel).toBe(5);
  await parallel.fill('50');
  await parallel.press('Enter');
  await expect(toasts(page)).toContainText('conductor.max_parallel');
  await expect(parallel).toHaveValue('5');
  expect(settingsOnDisk(board).conductor.max_parallel).toBe(5);
});

test('routines show what each is due and the ticket it made, read live from the board', async ({
  page,
  board,
}) => {
  await board.open(page, 'settings');
  const routines = page.getByRole('region', { name: 'Routines' });
  await expect(routines).toContainText('No routines yet.');

  // Written in a terminal, as routines are: the page follows the board.
  board.clara([
    'config',
    'routines',
    JSON.stringify([
      { name: 'deps', title: 'Audit the dependencies', every: 'weekly:mon' },
      { name: 'invoices', title: 'Send the invoices', every: 'monthly:1' },
    ]),
  ]);
  const items = routines.getByRole('listitem');
  await expect(items).toHaveText([
    /Audit the dependencies\s*Every Monday, as deps\. Next due \d{4}-\d\d-\d\d\.\s*Due \d{4}-\d\d-\d\d, no ticket yet/,
    /Send the invoices\s*On the 1st of each month, as invoices\./,
  ]);

  board.clara(['routine', 'run', 'deps', '--quiet']);
  const ticket = items.first().getByRole('link');
  await expect(ticket).toHaveText(/^PAY-\d+$/);
  const id = (await ticket.textContent()) ?? '';
  await ticket.click();
  await expect(
    page.getByRole('complementary', { name: `${id}: Audit the dependencies` }),
  ).toBeVisible();
});
