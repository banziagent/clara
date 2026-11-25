/**
 * Every Clara project on this machine (D-166): the list is reached from the project's name in
 * the sidebar, the board in use is marked, and another project opens from the same `clara
 * serve`, on a port and with a key of its own.
 */
import { expect, seriousViolations, test } from './clara.js';

test('the projects on this machine are listed, and another one opens on its own port', async ({
  page,
  board,
}) => {
  board.another('SHOP', 'Shop front');
  await board.open(page, 'board');

  // The project's name in the sidebar leads to every project.
  await page.getByRole('link', { name: /all projects/ }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  await expect(page.locator('#clara-main')).toHaveAccessibleName('All projects');
  await expect(page.locator('#clara-main [aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByText('2 projects')).toBeVisible();

  const payments = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: /Payments/ }) });
  await expect(payments.getByRole('link', { name: 'This board' })).toBeVisible();
  const shop = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: /Shop front/ }) });
  await expect(shop).toContainText('No tickets yet.');
  expect(await seriousViolations(page), 'the projects view').toEqual([]);

  const here = new URL(page.url()).port;
  await shop.getByRole('button', { name: 'Open Shop front' }).click();
  await expect(page).toHaveURL(/#\/board$/);
  expect(new URL(page.url()).port).not.toBe(here);
  await expect(page.locator('.connection-live')).toBeAttached();
  await expect(page.getByRole('link', { name: /all projects/ })).toContainText('Shop front');
});
