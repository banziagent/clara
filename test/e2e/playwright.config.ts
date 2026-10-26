/**
 * The browser journeys (SPEC E1), run by `node scripts/e2e.mjs` against a real `clara serve`.
 * Each test gets a board of its own, copied from one seeded through the CLI, and a server of
 * its own on a free port. A test that fails runs once more, with a trace, and the trace is kept.
 */
import { defineConfig } from '@playwright/test';

const ci = process.env.CI !== undefined && process.env.CI !== '';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results/e2e',
  // One folder of baselines per system: fonts are drawn differently on each.
  snapshotPathTemplate: '{testDir}/screenshots/{platform}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: ci,
  retries: 1,
  timeout: 30_000,
  expect: {
    timeout: 5_000,
    // Measured, not guessed (docs/EVIDENCE/M4.md). Run to run, a few card corners differ by
    // up to 5 levels of 255; a threshold of 0.02 passes them. Playwright's default of 0.2 also
    // passes a pale fill gone (the board's columns against a white page) and counts a changed
    // sentence as 87 pixels, which the 100 pixels of slack this had let through. At 0.02 the
    // sentence is 154 pixels and the columns 837,453; 10 pixels of slack is for another machine.
    toHaveScreenshot: {
      threshold: 0.02,
      maxDiffPixels: 10,
      animations: 'disabled',
      caret: 'hide',
    },
  },
  reporter: ci
    ? [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report' }]]
    : [['list']],
  use: {
    browserName: 'chromium',
    // Chromium itself, headless, rather than the separate headless shell: the shell draws no
    // frames on macOS 26, so nothing that waits for one (animations, screenshots) ever ends.
    channel: 'chromium',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /phone\.spec\.ts$/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'phone',
      testMatch: /phone\.spec\.ts$/,
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
