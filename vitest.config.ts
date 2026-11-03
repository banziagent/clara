import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  name: string;
  version: string;
};

export default defineConfig({
  define: {
    __CLARA_VERSION__: JSON.stringify(pkg.version),
    __CLARA_PACKAGE__: JSON.stringify(pkg.name),
  },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/e2e/**', 'node_modules/**', 'dist/**'],
    environment: 'node',
    // Tests never read the real home directory: every suite gets its own CLARA_HOME.
    setupFiles: ['test/helpers/setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Nothing retries except browser tests, which run under Playwright (E1).
    retry: 0,
    // The integration tests start real processes: git, the fake agent, Clara's MCP server.
    // More than four files at once on a busy machine sends it into swap, and tests that pass
    // in two seconds alone time out at twenty. Hosted runners have four cores, so CI changes little.
    maxWorkers: 4,
    coverage: {
      provider: 'v8',
      include: ['library/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 90, branches: 85 },
    },
  },
});
