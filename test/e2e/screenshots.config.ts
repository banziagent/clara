/**
 * `npm run screenshots`: the views as DESIGN.md shows them, written to `docs/screenshots/`.
 * The journeys' own settings, with one project, no retries and the shots as the only tests.
 */
import { defineConfig } from '@playwright/test';
import journeys from './playwright.config.js';

export default defineConfig({
  ...journeys,
  testMatch: '*.shot.ts',
  outputDir: '../../test-results/screenshots',
  retries: 0,
  projects: [{ name: 'screenshots' }],
});
