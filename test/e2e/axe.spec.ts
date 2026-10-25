/**
 * Every view, the ticket panel and every dialog, checked with axe in the light theme and the
 * dark one. A serious or critical violation fails the journey and names the rule and where.
 */
import type { Page } from '@playwright/test';
import { expect, seriousViolations, test } from './clara.js';

const VIEWS = [
  ['board', 'Board'],
  ['backlog', 'Backlog'],
  ['sprint', 'Sprint'],
  ['activity', 'Activity'],
  ['idea', 'Idea'],
  ['settings', 'Settings'],
  ['needs', /needs you/i],
] as const;

/** Opens something over the board, then says what to wait for. */
const OVERLAYS: readonly [string, (page: Page) => Promise<void>][] = [
  [
    'the ticket panel',
    async (page) => {
      await page.evaluate(() => {
        location.hash = '#/ticket/PAY-6';
      });
      await expect(page.getByRole('complementary', { name: /PAY-6/ })).toContainText(
        'Can a refund be larger',
      );
    },
  ],
  [
    'the new-ticket dialog',
    async (page) => {
      await page.keyboard.press('c');
      await expect(page.getByRole('dialog', { name: 'New ticket' })).toBeVisible();
    },
  ],
  [
    'the palette',
    async (page) => {
      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused();
      await page.keyboard.type('pay');
    },
  ],
  [
    'the shortcuts',
    async (page) => {
      await page.keyboard.press('Shift+?');
      await expect(page.getByRole('dialog', { name: /shortcuts/i })).toBeVisible();
    },
  ],
  [
    'closing a sprint',
    async (page) => {
      await page.evaluate(() => {
        location.hash = '#/sprint';
      });
      await page.getByRole('button', { name: 'Close sprint' }).click();
      await expect(page.getByRole('dialog', { name: 'Close S1, Checkout' })).toBeVisible();
    },
  ],
];

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`in the ${scheme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    });

    test('every view has no serious axe violation', async ({ page, board }) => {
      await board.open(page);
      for (const [route, title] of VIEWS) {
        await page.evaluate((hash) => {
          location.hash = hash;
        }, `#/${route}`);
        await expect(page.locator('#clara-main')).toHaveAccessibleName(title);
        await expect(page.locator('#clara-main [aria-busy="true"]')).toHaveCount(0);
        expect(await seriousViolations(page), `the ${route} view`).toEqual([]);
      }
    });

    for (const [name, open] of OVERLAYS) {
      test(`${name} has no serious axe violation`, async ({ page, board }) => {
        await board.open(page, 'board');
        await open(page);
        expect(await seriousViolations(page), name).toEqual([]);
      });
    }
  });
}
