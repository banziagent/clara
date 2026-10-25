/**
 * The work a person does for the agents: answering a blocker, reviewing what was sent for
 * review, running a sprint, and finding anything from the palette. Each change is read back
 * from disk with the CLI, as a teammate in the same folder would see it.
 */
import { expect, test, ticketOnDisk, toasts } from './clara.js';

test('a blocker is answered from what needs you, and the agent can go on', async ({
  page,
  board,
}) => {
  await board.open(page, 'needs');
  const need = page.locator('li.need').filter({ hasText: 'PAY-6' });
  await expect(need).toContainText('Can a refund be larger than the original charge');
  await need.getByRole('button', { name: 'Answer' }).click();
  await need.getByRole('textbox', { name: 'Answer PAY-6' }).fill('No: at most the charge.');
  await need.getByRole('button', { name: 'Send' }).click();

  await expect(toasts(page)).toContainText('Answered PAY-6; it is back in progress.');
  await expect(page.locator('li.need').filter({ hasText: 'PAY-6' })).toHaveCount(0);
  expect(ticketOnDisk(board, 'PAY-6').status).toBe('in_progress');
  expect(board.clara(['log', 'PAY-6'])).toContain('No: at most the charge.');
});

test('work in review is approved, and it is done', async ({ page, board }) => {
  await board.open(page, 'needs');
  const need = page.locator('li.need').filter({ hasText: 'PAY-8' });
  await expect(need).toContainText('Currency rounding happens in one function');
  await expect(need).toContainText('All 1 acceptance criteria met.');
  await need.getByRole('button', { name: 'Approve' }).click();

  await expect(toasts(page)).toContainText('Approved PAY-8; it is done.');
  await expect(page.locator('li.need').filter({ hasText: 'PAY-8' })).toHaveCount(0);
  expect(ticketOnDisk(board, 'PAY-8').status).toBe('done');
});

test('work in review is sent back with a note, and its holder keeps it', async ({
  page,
  board,
}) => {
  await board.open(page, 'needs');
  const need = page.locator('li.need').filter({ hasText: 'PAY-8' });
  await need.getByRole('button', { name: 'Request changes' }).click();
  await need
    .getByRole('textbox', { name: 'What to change on PAY-8' })
    .fill('Round half to even in the receipt too.');
  await need.getByRole('button', { name: 'Request changes' }).click();

  await expect(toasts(page)).toContainText('Sent PAY-8 back for changes.');
  expect(ticketOnDisk(board, 'PAY-8')).toMatchObject({
    status: 'in_progress',
    assignee: 'agent:claude',
  });
});

test('a sprint is closed with its unfinished work carried over, and the next one started', async ({
  page,
  board,
}) => {
  await board.open(page, 'sprint');
  await expect(page.getByRole('textbox', { name: 'Goal' })).toHaveValue('People can pay by card');
  await page.getByRole('button', { name: 'Close sprint' }).click();

  const dialog = page.getByRole('dialog', { name: 'Close S1, Checkout' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Into S2, Refunds' }).check();
  await dialog.getByRole('button', { name: 'Close sprint' }).click();
  await expect(dialog).toBeHidden();
  await expect(toasts(page)).toContainText('Closed S1;');
  await expect(toasts(page)).toContainText('moved to S2.');
  expect(ticketOnDisk(board, 'PAY-7').sprint).toBe('S2');
  expect(ticketOnDisk(board, 'PAY-5').sprint).toBe('S1');

  await page.getByRole('button', { name: 'S1: show another sprint' }).click();
  await page.getByRole('option', { name: /S2/ }).click();
  await page.getByRole('button', { name: 'Start sprint' }).click();
  await expect(toasts(page)).toContainText('Started S2, Refunds.');
  expect(board.clara(['sprint', 'show', 'S2'])).toMatch(/active/i);
});

test('the palette goes to a view and opens a ticket', async ({ page, board }) => {
  await board.open(page, 'board');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('combobox', { name: 'Command palette' });
  await expect(palette).toBeFocused();
  await palette.fill('backlog');
  await page.keyboard.press('Enter');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Backlog');

  await page.keyboard.press('ControlOrMeta+k');
  await palette.fill('apple pay');
  await expect(page.getByRole('option', { name: /PAY-11 Support Apple Pay/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: /PAY-11/ })).toContainText(
    'Support Apple Pay',
  );
  await expect(page).toHaveURL(/#\/ticket\/PAY-11$/);
});
