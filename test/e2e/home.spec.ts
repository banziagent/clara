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
