/**
 * Docs (D7): the drafts agents proposed, waiting for a person, who accepts or rejects each with
 * an Undo; the accepted playbooks and decisions; and the pages people keep in `.clara/docs`,
 * read as written. The sample board has the conventions, a spec, a decision written by hand and
 * a playbook Claude proposed after PAY-8.
 */
import type { Page } from '@playwright/test';
import { type Board, expect, seriousViolations, test, toasts } from './clara.js';

const DRAFT = 'Round money with roundHalfEven';
const DRAFT_ROUTE = 'docs?doc=playbook/round-money-with-roundhalfeven';

const group = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name} \\d+$`) });

function noteOnDisk(board: Board, kind: string, name: string): Record<string, unknown> {
  return (
    JSON.parse(board.clara(['docs', 'show', kind, name, '--json'])) as {
      note: Record<string, unknown>;
    }
  ).note;
}

test('a draft waits for a person, who accepts it and can take it back', async ({ page, board }) => {
  await board.open(page, 'board');
  await page.keyboard.press('g');
  await page.keyboard.press('d');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Notes');
  // Notes are the project's second tab (D-164), and the sidebar marks the project.
  await expect(page.getByRole('link', { name: 'Notes' })).toHaveAttribute('aria-current', 'page');
  await expect(
    page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Project' }),
  ).toHaveAttribute('aria-current', 'page');

  // What is kept, grouped: the draft first, then what is accepted, then the pages.
  await expect(group(page, 'Drafts').getByRole('link')).toHaveText([DRAFT]);
  await expect(group(page, 'Drafts').getByRole('link')).toHaveAccessibleDescription(
    /^Playbook\s*from claude \(agent\)/,
  );
  await expect(group(page, 'Playbooks')).toContainText('None yet. A playbook says how');
  const decision = group(page, 'Decisions').getByRole('link');
  await expect(decision).toHaveText(['Card numbers are tokenised in the browser']);
  await expect(decision).toHaveAccessibleDescription('Written by hand');
  await expect(group(page, 'Pages').getByRole('link')).toHaveText([
    'How we work on payments',
    'Refunds',
  ]);
  await expect(
    group(page, 'Pages').getByRole('link', { name: 'How we work on payments' }),
  ).toHaveAccessibleDescription('In every context pack');
  await expect(page.getByText('Choose a doc to read it.')).toBeVisible();

  // The draft: who proposed it, what it says, and which agents it would reach.
  await group(page, 'Drafts').getByRole('link', { name: DRAFT }).click();
  await expect(page).toHaveURL(/#\/docs\?doc=playbook\/round-money-with-roundhalfeven$/);
  const reader = page.locator('.run-detail');
  await expect(reader.getByRole('heading', { level: 2 })).toHaveText(DRAFT);
  await expect(reader.locator('.docs-kind')).toHaveText('Draft playbook');
  await expect(reader.locator('.docs-standing')).toContainText('Proposed by claude');
  await expect(reader.locator('.docs-text code').first()).toHaveText('roundHalfEven');
  await expect(reader).toContainText('Once accepted, it goes to the agents working on:');
  const reach = reader.locator('.docs-reach > li');
  await expect(reach).toHaveText([
    'PAY-8, or work under or waiting for it',
    'work labelled refunds',
    'work that changed src/money.ts',
  ]);
  await expect(reader.getByRole('link', { name: 'PAY-8' })).toHaveAttribute(
    'href',
    '#/ticket/PAY-8',
  );
  await expect(reader).toContainText('.clara/playbooks/round-money-with-roundhalfeven.md');

  // Accepted from the keyboard, then taken back.
  await reader.getByRole('button', { name: 'Accept' }).focus();
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText(`Accepted the playbook “${DRAFT}”.`);
  await expect(group(page, 'Playbooks').getByRole('link')).toHaveText([DRAFT]);
  await expect(group(page, 'Drafts')).toContainText('No drafts wait for a person.');
  await expect(reader.locator('.docs-kind')).toHaveText('Playbook');
  await expect(reader.locator('.docs-standing')).toContainText('Accepted by ada');
  await expect(reader.locator('.docs-standing')).toContainText('proposed by claude');
  await expect(reader).toContainText('It goes to the agents working on:');
  await expect(reader.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  expect(noteOnDisk(board, 'playbook', 'round-money-with-roundhalfeven')).toMatchObject({
    status: 'accepted',
    accepted_by: 'ada',
  });

  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toasts(page)).toContainText('Undone.');
  await expect(group(page, 'Drafts').getByRole('link')).toHaveText([DRAFT]);
  await expect(reader.getByRole('button', { name: 'Accept' })).toBeVisible();
  expect(noteOnDisk(board, 'playbook', 'round-money-with-roundhalfeven')).toMatchObject({
    status: 'draft',
  });
  expect(await seriousViolations(page), 'a draft').toEqual([]);
});

test('rejecting a draft asks first, and keeps the reason in the activity log', async ({
  page,
  board,
}) => {
  board.clara(
    [
      'docs',
      'propose',
      'decision',
      'Refunds never exceed the charge',
      '--tickets',
      'PAY-6',
      '--body',
      'A refund larger than the charge is refused. Shipping is refunded as part of the charge.',
    ],
    'agent:codex',
  );
  await board.open(page, 'docs?doc=decision/refunds-never-exceed-the-charge');
  const reader = page.locator('.run-detail');
  await expect(reader.getByRole('heading', { level: 2 })).toHaveText(
    'Refunds never exceed the charge',
  );
  await expect(group(page, 'Drafts').getByRole('link')).toHaveCount(2);

  // Kept, the first time.
  await reader.getByRole('button', { name: 'Reject' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reject this draft decision?' });
  await expect(dialog.getByRole('textbox', { name: 'Why, if you like' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  await expect(dialog).toBeHidden();
  expect(noteOnDisk(board, 'decision', 'refunds-never-exceed-the-charge').status).toBe('draft');

  // Rejected, with why.
  await reader.getByRole('button', { name: 'Reject' }).click();
  await dialog
    .getByRole('textbox', { name: 'Why, if you like' })
    .fill('Not decided yet: PAY-6 asks the question, and finance has not answered.');
  await dialog.getByRole('button', { name: 'Reject draft' }).click();
  await expect(dialog).toBeHidden();
  await expect(toasts(page)).toContainText(
    'Rejected the draft: the decision “Refunds never exceed the charge”.',
  );
  await expect(page).toHaveURL(/#\/docs$/);
  await expect(group(page, 'Drafts').getByRole('link')).toHaveText([DRAFT]);
  expect(() => noteOnDisk(board, 'decision', 'refunds-never-exceed-the-charge')).toThrow();
  const log = JSON.parse(board.clara(['log', '--limit', '1', '--json'])) as {
    events: { kind: string; actor: string; data: Record<string, unknown> }[];
  };
  expect(log.events[0]).toMatchObject({
    kind: 'knowledge_rejected',
    actor: 'ada',
    data: {
      kind: 'decision',
      title: 'Refunds never exceed the charge',
      reason: 'Not decided yet: PAY-6 asks the question, and finance has not answered.',
    },
  });

  // The activity feed says so, and Undo brings the draft back.
  await page.evaluate(() => {
    location.hash = '#/activity';
  });
  await expect(page.locator('.activity-item').first()).toContainText(
    'ada rejected the draft decision: “Refunds never exceed the charge”',
  );
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toasts(page)).toContainText('Undone.');
  expect(noteOnDisk(board, 'decision', 'refunds-never-exceed-the-charge').status).toBe('draft');
});

test('what an agent wrote is shown as text, never run', async ({ page, board }) => {
  const title = '<img src=x onerror="document.title=1"> Retry <b>webhooks</b>';
  board.clara(
    [
      'docs',
      'propose',
      'playbook',
      title,
      '--name',
      'retry-webhooks',
      '-l',
      'webhooks',
      '--body',
      'Retry with backoff.\n\n<script>document.title = 2</script>\n\n[Read more](javascript:alert(3))',
    ],
    'agent:codex',
  );
  await board.open(page, 'docs?doc=playbook/retry-webhooks');
  const reader = page.locator('.run-detail');
  await expect(reader.getByRole('heading', { level: 2 })).toHaveText(title);
  await expect(group(page, 'Drafts').getByRole('link', { name: title })).toBeVisible();
  await expect(reader.locator('.docs-text')).toContainText('Retry with backoff.');
  await expect(page.locator('.docs img, .docs script, .docs b')).toHaveCount(0);
  await expect(reader.locator('.docs-text a[href^="javascript"]')).toHaveCount(0);
  expect(await page.title()).not.toMatch(/^[12]$/);
});

test('a link to a doc that is gone, or names none, says so', async ({ page, board }) => {
  await board.open(page, 'docs?doc=playbook/deploy-on-fridays');
  await expect(page.getByText('There is no playbook called deploy-on-fridays.')).toBeVisible();
  // The list stays, so another is a click away.
  await expect(group(page, 'Pages').getByRole('link')).toHaveCount(2);
  await page.locator('.run-detail').getByRole('link', { name: 'All docs' }).click();
  await expect(page).toHaveURL(/#\/docs$/);
  await expect(page.getByText('Choose a doc to read it.')).toBeVisible();

  await page.evaluate(() => {
    location.hash = '#/docs?doc=../config';
  });
  await expect(page.getByText('That link names no doc.')).toBeVisible();
  expect(await seriousViolations(page), 'a doc that is not there').toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the list and a doc each fill the screen, with a way back', async ({ page, board }) => {
    await board.open(page, 'docs');
    await group(page, 'Pages').getByRole('link', { name: 'How we work on payments' }).tap();
    await expect(page).toHaveURL(/#\/docs\?doc=page\/conventions$/);
    // The page's own heading is its title, shown once.
    await expect(page.getByRole('heading', { name: 'How we work on payments' })).toHaveCount(1);
    await expect(page.locator('.docs-kind')).toHaveText('Page');
    await expect(page.getByText('Every agent’s context pack carries this page')).toBeVisible();
    await expect(page.locator('.docs-text li').first()).toContainText('never leaves the vault');
    await expect(group(page, 'Drafts')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.getByRole('link', { name: 'All docs' }).tap();
    await expect(page).toHaveURL(/#\/docs$/);
    await expect(group(page, 'Drafts').getByRole('link')).toHaveText([DRAFT]);
    await group(page, 'Drafts').getByRole('link', { name: DRAFT }).tap();
    await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/${DRAFT_ROUTE.replace(/[?]/g, '\\?')}$`));
  });
});
