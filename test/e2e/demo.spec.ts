/**
 * Demo 1 in a browser (SPEC A6): `clara demo` opens a living board, labelled a simulation, on
 * which scripted agents work a small project's first release, and the dependency graph lights
 * up as work lands. The demo runs at the pace a person watches, so this follows it until the
 * first ticket others wait for is merged, then stops it with Ctrl-C, as a person would.
 */
import { existsSync } from 'node:fs';
import { type Demo, expect, seriousViolations, startDemo, test } from './clara.js';

let demo: Demo | undefined;

test.afterEach(async () => {
  await demo?.stop();
  demo?.remove();
  demo = undefined;
});

test('the demo’s graph lights up as the agents’ work lands', async ({ page }) => {
  test.setTimeout(180_000);
  demo = await startDemo();

  // The system's browser is handed a file that opens the board, never the link with its key.
  await expect.poll(() => demo?.opened() ?? []).toHaveLength(1);
  const opener = demo.opened()[0] ?? '';
  expect(opener).not.toContain('#key=');

  await page.goto(demo.link);
  await expect(page.locator('.connection-live')).toBeAttached();
  // Every screen says it is a simulation.
  await expect(page.locator('.banner-simulation')).toContainText('This is a simulation');
  await page.evaluate(() => {
    location.hash = '#/graph';
  });

  // The graph shows the release's sprint: LED-4 waits for LED-3, and LED-6 for LED-2 and LED-4.
  const node = (id: string) => page.locator(`[data-node="${id}"] a`);
  await expect(node('LED-6')).toBeVisible();
  await expect(node('LED-4')).toHaveClass(/graph-node-waiting/);
  await expect(node('LED-6')).toHaveClass(/graph-node-waiting/);
  // The backlog's ticket is not in the sprint, and the work done before the board is not either.
  await expect(node('LED-7')).toHaveCount(0);
  await expect(node('LED-1')).toHaveCount(0);

  // An agent's run lights its ticket while it works.
  await expect(page.locator('.graph-node-going').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.graph-node-going').first()).toContainText(/(atlas|juniper), /);

  // LED-3 is reviewed, approved by the lead and merged; what waited on it can start.
  await expect(node('LED-3')).toHaveClass(/graph-node-done/, { timeout: 150_000 });
  await expect(node('LED-4')).not.toHaveClass(/graph-node-waiting/);
  await expect(node('LED-5')).not.toHaveClass(/graph-node-waiting/);

  expect(await seriousViolations(page), 'the demo’s graph').toEqual([]);

  // Ctrl-C stops it, and the demo's folder and the opener go with it.
  const ended = await demo.stop();
  expect(ended.code, ended.out).toBe(0);
  expect(demo.left()).toEqual([]);
  expect(existsSync(opener)).toBe(false);
});
