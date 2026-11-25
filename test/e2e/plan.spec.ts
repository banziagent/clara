/**
 * The plan, on its own page (D10, D-164): a plan proposed with `clara plan` by E1's fake planner, read
 * as a tree, edited, applied in one change and taken back with Undo; and a plan discarded. What
 * the page did is read back from the CLI, as a teammate in the same folder would see it.
 */
import { expect, seriousViolations, test, ticketOnDisk, toasts } from './clara.js';

const IDEA = `# Payments

Take card payments and refunds without a person in the loop for the common case.

## Who it is for

Shops with one developer and no finance team.

## Receipts

- Email a receipt after each charge
- Resend a receipt from the dashboard

## Payouts

- Show the date of the next payout
`;

interface Listed {
  plans: { id: string; status: string }[];
}

test('a proposed plan is edited, applied in one change and taken back', async ({ page, board }) => {
  expect(board.plan(IDEA)).toContain('agent:claude proposed a plan.');
  await board.open(page, 'plan');
  const plan = page.getByRole('region', { name: 'Plan' });
  await expect(plan).toContainText('Waiting for review');
  await expect(plan).toContainText('Builds receipts, then payouts, a story at a time.');
  await expect(plan.locator('.plan-epic > .plan-row .plan-title')).toHaveText([
    'Receipts',
    'Payouts',
  ]);
  await expect(plan.getByRole('heading', { name: 'Risks' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  // Payouts waits for a later plan: its story and the epic are left out.
  await plan.getByRole('checkbox', { name: 'Keep S3' }).uncheck();
  await plan.getByRole('checkbox', { name: 'Keep E2' }).uncheck();
  await expect(plan.locator('.plan-row-skipped .plan-ref')).toHaveText(['E2', 'S3']);

  await plan.getByRole('button', { name: 'Edit S2' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit S2' });
  await dialog.getByLabel('Title').fill('Resend a receipt by email');
  await dialog.getByLabel('Points').fill('3');
  expect(await seriousViolations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(plan.locator('.plan-row', { hasText: 'S2' })).toContainText(
    'Resend a receipt by email',
  );
  await expect(plan.locator('.plan-row', { hasText: 'S2' })).toContainText('3 points');

  await plan.getByRole('button', { name: 'Apply the plan' }).click();
  await expect(toasts(page)).toContainText('Applied the plan: 3 new tickets, 1 sprint.');
  await expect(plan).toContainText('Applied by');
  await expect(plan.getByRole('button', { name: 'Apply the plan' })).toHaveCount(0);
  // The epic first, then its stories in the order they wait for each other.
  await expect(plan.locator('.plan-made')).toHaveText(['PAY-13', 'PAY-14', 'PAY-15']);
  expect(ticketOnDisk(board, 'PAY-15')).toMatchObject({
    title: 'Resend a receipt by email',
    points: 3,
    status: 'todo',
  });

  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toasts(page)).toContainText('Undone. The plan waits for review again.');
  await expect(plan).toContainText('Waiting for review');
  await expect(plan.getByRole('button', { name: 'Apply the plan' })).toBeEnabled();
});

test('edits that cross are kept apart, and Apply waits for both', async ({ page, board }) => {
  // Regression: the first edit back cleared "saving" for all, so Apply could go while another
  // was on its way, and a refusal put back the whole plan as it was, undoing the other's box.
  board.plan(IDEA);
  await board.open(page, 'plan');
  const plan = page.getByRole('region', { name: 'Plan' });
  await expect(plan).toContainText('Waiting for review');

  // The first edit is held on its way and then refused; the others go through.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let edits = 0;
  await page.route('**/api/ops/plan.edit', async (route) => {
    edits += 1;
    if (edits > 1) {
      await route.continue();
      return;
    }
    await held;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: { code: 'CONFLICT', message: 'Someone else changed the plan.', hint: 'Try again.' },
      }),
    });
  });

  await plan.getByRole('checkbox', { name: 'Keep S1' }).uncheck();
  const answered = page.waitForResponse('**/api/ops/plan.edit');
  await plan.getByRole('checkbox', { name: 'Keep S3' }).uncheck();
  await answered;
  // S3 is saved and S1 is still on its way: Apply and S1's box wait, S3's box is free.
  await expect(plan.getByRole('checkbox', { name: 'Keep S3' })).toBeEnabled();
  await expect(plan.getByRole('checkbox', { name: 'Keep S3' })).not.toBeChecked();
  await expect(plan.getByRole('checkbox', { name: 'Keep S1' })).toBeDisabled();
  await expect(plan.getByRole('checkbox', { name: 'Keep S1' })).not.toBeChecked();
  await expect(plan.getByRole('button', { name: 'Apply the plan' })).toBeDisabled();

  release();
  await expect(toasts(page)).toContainText('Someone else changed the plan.');
  // Only S1 goes back; S3 stays left out, as the board has it.
  await expect(plan.getByRole('checkbox', { name: 'Keep S1' })).toBeChecked();
  await expect(plan.getByRole('checkbox', { name: 'Keep S3' })).not.toBeChecked();
  await expect(plan.locator('.plan-row-skipped .plan-ref')).toHaveText(['S3']);
  await expect(plan.getByRole('button', { name: 'Apply the plan' })).toBeEnabled();
  const shown = JSON.parse(board.clara(['plan', 'show', '--json'])) as {
    plan: { stories: { ref: string; skip: boolean }[] };
  };
  expect(shown.plan.stories.map((story) => [story.ref, story.skip])).toEqual([
    ['S1', false],
    ['S2', false],
    ['S3', true],
  ]);
});

test('a plan is discarded, and the page says how to get one', async ({ page, board }) => {
  // A link from before D-164, to the plan beside the idea, opens the plan's own page.
  await board.open(page, 'project');
  await page.evaluate(() => {
    location.hash = '#/idea?side=plan';
  });
  await expect(page).toHaveURL(/#\/plan$/);
  await expect(
    page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Project' }),
  ).toHaveAttribute('aria-current', 'page');
  const plan = page.getByRole('region', { name: 'Plan' });
  await expect(plan).toContainText('No plan yet.');
  await expect(plan.locator('code')).toHaveText('clara plan');

  // Proposed in a terminal while the page is open, the plan shows without a reload.
  board.plan(IDEA);
  await expect(plan).toContainText('Waiting for review');
  await plan.getByRole('button', { name: 'Discard' }).click();
  const dialog = page.getByRole('dialog', { name: 'Discard this plan?' });
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(toasts(page)).toContainText('Discarded the plan.');
  await expect(plan).toContainText('Discarded');
  await expect(plan.getByRole('button', { name: 'Apply the plan' })).toHaveCount(0);
  const listed = JSON.parse(board.clara(['plan', 'list', '--json'])) as Listed;
  expect(listed.plans.map((each) => each.status)).toEqual(['discarded']);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('home says a plan waits, and its page fills the screen', async ({ page, board }) => {
    board.plan(IDEA);
    await board.open(page, 'home');
    const notice = page.getByRole('status').filter({ hasText: 'A plan waits for your yes.' });
    await expect(notice).toContainText('Builds receipts, then payouts, a story at a time.');
    await notice.getByRole('link', { name: 'Review the plan' }).tap();
    await expect(page).toHaveURL(/#\/plan\?plan=/);
    const plan = page.getByRole('region', { name: 'Plan' });
    await expect(plan).toContainText('Waiting for review');
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('the brief and how it reads are one switch apart', async ({ page, board }) => {
    await board.open(page, 'idea');
    await page.locator('#idea-text').fill(IDEA);
    await expect(page.getByRole('radio', { name: 'Plan' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Preview' }).check();
    await expect(page.locator('#idea-text')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Who it is for' })).toBeVisible();
    await page.getByRole('radio', { name: 'Write' }).check();
    await expect(page.locator('#idea-text')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});
