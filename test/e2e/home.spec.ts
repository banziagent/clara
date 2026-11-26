/**
 * The workspace's home (M9, D-141): a board that is one project of a workspace offers Home,
 * every project side by side with what is in progress, blocked and waiting on you. This board's
 * tickets open from it; another project's are shown, not linked, as they live on its own board.
 * A board in no workspace does not offer it.
 */
import { expect, ME, seriousViolations, startWorkspace, test, type Workspace } from './clara.js';

let workspace: Workspace | undefined;

test.afterEach(async () => {
  await workspace?.remove();
  workspace = undefined;
});

test('home shows every project of the workspace, and opens only this board’s tickets', async ({
  page,
}) => {
  workspace = await startWorkspace();
  await page.goto(workspace.link);
  await expect(page.locator('.connection-live')).toBeAttached();

  const views = page.getByRole('navigation', { name: 'Views' });
  await views.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/#\/home$/);

  const api = page.getByRole('region', { name: /API/ });
  const web = page.getByRole('region', { name: /WEB/ });
  await expect(web).toContainText('this board');
  await expect(api).not.toContainText('this board');

  // API-1 waits on the person serving the board: blocked, with its question, and not a link.
  await expect(api.getByRole('list', { name: /Needs you/ })).toContainText('API-1');
  await expect(api.getByRole('list', { name: /Blocked/ })).toContainText('How many a minute?');
  await expect(api.getByRole('link')).toHaveCount(0);

  const ticket = web
    .getByRole('list', { name: /In progress/ })
    .getByRole('link', { name: /WEB-1/ });
  await expect(ticket).toContainText('Send sign-in links by email');
  await expect(web.getByRole('list', { name: /In progress/ })).toContainText(ME);
  expect(await seriousViolations(page)).toEqual([]);

  await ticket.click();
  await expect(page).toHaveURL(/#\/ticket\/WEB-1$/);
  await expect(
    page.getByRole('complementary', { name: 'WEB-1: Send sign-in links by email' }),
  ).toBeVisible();
});

test('a board in no workspace has a home of its own (D-164)', async ({ page, board }) => {
  await board.open(page);
  const views = page.getByRole('navigation', { name: 'Views' });
  await expect(views.getByRole('link', { name: 'Board' })).toBeVisible();
  await views.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/#\/home$/);
  const main = page.locator('#clara-main');
  await expect(main).toHaveAccessibleName('Home');
  // What waits for the person, and the chats open now; not the workspace's projects.
  await expect(main.getByRole('heading', { name: 'Waiting for you' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Working now' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Projects' })).toHaveCount(0);
});

test('a project’s home shows its brief, how its work flows, its epics, its week and its brain', async ({
  page,
  board,
}) => {
  await board.open(page, 'home');
  const main = page.locator('#clara-main');

  // The brief's first line, past its heading, opens the brief.
  const brief = main.getByRole('link', { name: /^Take card payments and refunds/ });
  await expect(brief).toBeVisible();
  await expect(main.locator('.projects-counts')).toContainText('1 done');

  // An open sprint is shown in place of what is up next.
  await expect(main.getByRole('heading', { name: 'Sprint' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Up next' })).toHaveCount(0);

  // Each epic with how much of its work is done, opening the backlog of its tickets.
  const epics = main.getByRole('region', { name: /^Epics/ });
  const cards = epics.getByRole('link', { name: /PAY-1 Card payments/ });
  await expect(cards).toContainText('1 of 4 done');

  const week = main.getByRole('region', { name: 'This week' });
  await expect(week.getByRole('definition').first()).toContainText('1');
  await expect(week.getByRole('link', { name: 'See the insights' })).toBeVisible();

  const recent = main.getByRole('region', { name: 'Recent activity' });
  await expect(recent.getByRole('listitem').first()).toBeVisible();

  const brain = main.getByRole('region', { name: 'From the brain' });
  await expect(brain).toContainText(/\d+ notes/);
  const most = brain.getByRole('list', { name: 'Most linked notes' }).getByRole('link');
  await expect(most.first()).toBeVisible();
  expect(await seriousViolations(page), 'the home').toEqual([]);

  await cards.click();
  await expect(page).toHaveURL(/#\/backlog\?q=epic(%3A|:)PAY-1$/);
  await page.goBack();
  await most.first().click();
  await expect(page).toHaveURL(/#\/brain\?note=/);
  await expect(page.getByRole('complementary', { name: /^Note: / })).toBeVisible();
});
