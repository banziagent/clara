/**
 * The views, each with something to wait for, so a check or a screenshot sees the view at
 * rest rather than on its way in. Shared by the screenshot comparison and `npm run screenshots`.
 */
import type { Page } from '@playwright/test';
import { expect } from './clara.js';

export interface View {
  /** The address after `#/`. */
  route: string;
  /** A name for a file. */
  name: string;
  ready(page: Page): Promise<void>;
}

export const VIEWS: readonly View[] = [
  {
    route: 'home',
    name: 'home',
    // What waits for the person (the sample board has two), the sprint, and the parts read
    // after the board: the brief, the latest activity and the notes most linked.
    ready: async (page) => {
      await expect(page.locator('.ph-list a')).toHaveCount(2);
      await expect(page.getByRole('heading', { name: 'Sprint' })).toBeVisible();
      await expect(page.locator('.ph-brief-link')).toBeVisible();
      await expect(page.locator('.ph-activity li').first()).toBeVisible();
      await expect(page.locator('.ph-notes a').first()).toBeVisible();
    },
  },
  {
    route: 'board',
    name: 'board',
    ready: (page) => expect(page.locator('[data-card-face="PAY-3"]')).toBeVisible(),
  },
  {
    route: 'ticket/PAY-3',
    name: 'ticket',
    ready: (page) =>
      expect(page.getByRole('checkbox', { name: 'No card number is stored' })).toBeVisible(),
  },
  {
    route: 'needs',
    name: 'needs',
    ready: (page) => expect(page.locator('li.need').first()).toBeVisible(),
  },
  {
    route: 'backlog',
    name: 'backlog',
    ready: (page) => expect(page.getByText('9 tickets to do')).toBeVisible(),
  },
  {
    route: 'sprint',
    name: 'sprint',
    ready: (page) => expect(page.getByRole('img', { name: /Burndown/ })).toBeVisible(),
  },
  {
    route: 'graph',
    name: 'graph',
    // The forecast comes in after the drawing, and moves the line above it.
    ready: async (page) => {
      await expect(page.locator('[data-node="PAY-8"] a')).toContainText('In review');
      await expect(page.locator('.graph-outlook')).toBeVisible();
    },
  },
  {
    route: 'activity',
    name: 'activity',
    ready: (page) => expect(page.locator('.activity-day').first()).toBeVisible(),
  },
  {
    // A day after every change: the board as it is now, replayed from the log.
    route: 'activity?at=2099-12-31',
    name: 'replay',
    ready: (page) =>
      expect(page.locator('.replay-board:not([aria-busy]) .replay-ticket').first()).toBeVisible(),
  },
  {
    route: 'idea',
    name: 'idea',
    // A phone shows the text being written and keeps the preview behind a switch.
    ready: async (page) => {
      await expect(page.locator('#idea-text')).toHaveValue(/Who it is for/);
      if (await page.locator('[aria-labelledby="idea-read"]').isVisible()) {
        await expect(page.getByRole('heading', { name: 'Who it is for' })).toBeVisible();
      }
    },
  },
  {
    route: 'project',
    name: 'project',
    ready: (page) =>
      expect(
        page.locator('.project-brief-text').getByRole('heading', { name: 'Who it is for' }),
      ).toBeVisible(),
  },
  {
    route: 'docs?doc=playbook/round-money-with-roundhalfeven',
    name: 'docs',
    // The draft Claude proposed, with what it reaches, beside the list it waits in.
    ready: async (page) => {
      await expect(
        page.getByRole('heading', { name: 'Round money with roundHalfEven' }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
    },
  },
  {
    route: 'insights',
    name: 'insights',
    // The one done ticket's band, in today's column, once the plot has its size.
    ready: (page) => expect(page.locator('svg.chart-plot path.insights-flow-done')).toHaveCount(1),
  },
  {
    route: 'review?ticket=PAY-8',
    name: 'review',
    ready: (page) =>
      expect(page.locator('.diff-path')).toHaveText(['src/money.test.ts', 'src/money.ts']),
  },
  {
    route: 'agents',
    name: 'agents',
    ready: (page) => expect(page.getByText('No chats yet.')).toBeVisible(),
  },
  {
    route: 'agents?show=runs',
    name: 'runs',
    ready: (page) => expect(page.getByText('No agent has run here yet.')).toBeVisible(),
  },
  {
    route: 'settings',
    name: 'settings',
    ready: (page) => expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible(),
  },
];

/** A view by its name. */
export function view(name: string): View {
  const found = VIEWS.find((each) => each.name === name);
  if (found === undefined) throw new Error(`There is no view called ${name}.`);
  return found;
}

/**
 * Goes to a view on the open page, without loading it again, and waits for it at rest: its own
 * content, and the header's count of what needs the person (the sample board has two), which
 * is asked for once the board has been still a moment.
 */
export async function goTo(page: Page, view: View): Promise<void> {
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#/${view.route}`);
  await view.ready(page);
  await expect(page.locator('#clara-main [aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('a.counter')).toHaveAccessibleName('2 tickets need you');
}
