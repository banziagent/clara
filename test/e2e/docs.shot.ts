/**
 * The pictures in the docs (DESIGN.md, "Screenshots"): every view, the ticket and the palette at
 * 1440, 1024 and 390 pixels wide, in light and dark, of the same payments board the journeys
 * use; then an agent's question in "needs you" and the run's log, from a real `clara start`
 * with E1's fake agent as `claude`. Written to `docs/screenshots/<view>-<width>-<theme>.png` by
 * `npm run screenshots`.
 */
import { join } from 'node:path';
import { expect, readyForRuns, test } from './clara.js';
import { goTo, VIEWS, view } from './views.js';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'screenshots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
] as const;

for (const size of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`${size.width} wide, ${theme}`, () => {
      const phone = size.width < 768;
      test.use({
        viewport: size,
        isMobile: phone,
        hasTouch: phone,
        colorScheme: theme,
        reducedMotion: 'reduce',
      });

      test('every view, and the palette', async ({ page, board }) => {
        const file = (name: string) => join(OUT, `${name}-${size.width}-${theme}.png`);
        await board.open(page);
        for (const each of VIEWS) {
          await goTo(page, each);
          await page.screenshot({ path: file(each.name) });
        }
        await goTo(page, view('board'));
        await page.keyboard.press('ControlOrMeta+k');
        await page.getByRole('combobox', { name: 'Command palette' }).fill('refund');
        await expect(page.getByRole('option', { name: /Partial refunds/ })).toBeVisible();
        await page.screenshot({ path: file('palette') });
      });

      test('an agent asking leave, and its run', async ({ page, board }) => {
        // A real run starts node three times over (Clara, the agent, Clara's MCP server).
        test.setTimeout(120_000);
        const file = (name: string) => join(OUT, `${name}-${size.width}-${theme}.png`);
        readyForRuns(board);
        const run = board.start('PAY-7', 'permission');
        await board.open(page, 'needs');
        const ask = page.locator('.ask').filter({ hasText: 'PAY-7' });
        await expect(ask).toContainText('asks to use Bash', { timeout: 60_000 });
        await page.screenshot({ path: file('ask') });
        await ask.getByRole('button', { name: 'Allow' }).click();
        expect((await run).code).toBe(0);
        await page.evaluate(() => {
          location.hash = '#/runs';
        });
        const row = page.locator('.run-row').filter({ hasText: 'PAY-7' });
        await expect(row).toContainText('Handed in');
        await row.getByRole('link').click();
        await expect(page.getByRole('log')).toContainText('Working on PAY-7.');
        await page.screenshot({ path: file('run') });
      });
    });
  }
}
