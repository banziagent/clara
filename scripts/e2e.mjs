// The browser journeys (SPEC E1): Playwright against a real `clara serve`, in Chromium.
//
//   node scripts/e2e.mjs                       every journey
//   node scripts/e2e.mjs board -g "drag"       any Playwright arguments, passed through
//   node scripts/e2e.mjs --install             fetch the browser, into .playwright-browsers/
//   node scripts/e2e.mjs --install --with-deps and the system libraries it needs (Linux, CI)
//   node scripts/e2e.mjs --screenshots         the pictures in docs/screenshots/ (DESIGN.md)
//
// The browser lives in the project, not in a folder of the user's (SPEC B5: install nothing
// globally). Screenshot baselines are per system; on a system with none yet, the run writes
// them instead of comparing, says so, and they are compared from the next run on.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const playwright = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const baselines = join(root, 'test', 'e2e', 'screenshots', process.platform);
const pictures = join(root, 'docs', 'screenshots');

process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(root, '.playwright-browsers');
const screenshots = process.argv.includes('--screenshots');
const args = process.argv.slice(2).filter((arg) => arg !== '--screenshots');
const config = join(
  root,
  'test',
  'e2e',
  screenshots ? 'screenshots.config.ts' : 'playwright.config.ts',
);

/** @param {string[]} command */
function run(command) {
  const result = spawnSync(process.execPath, [playwright, ...command], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  return result.status ?? 1;
}

if (args.includes('--install')) {
  // Chromium itself, not the headless shell, which draws no frames on macOS 26.
  const install = ['install', 'chromium', '--no-shell'];
  if (args.includes('--with-deps')) install.push('--with-deps');
  process.exit(run(install));
}

for (const built of ['dist/cli.js', 'dist/web/index.html']) {
  if (!existsSync(join(root, built))) {
    console.error(`${built} is missing. Run \`npm run build\` first: the journeys use the build.`);
    process.exit(1);
  }
}

const { chromium } = await import('@playwright/test');
if (!existsSync(chromium.executablePath())) {
  console.error(
    `Chromium is not in ${relative(root, process.env.PLAYWRIGHT_BROWSERS_PATH) || '.'}.\n` +
      'Fetch it once with `npm run e2e -- --install` (about 150 MB, kept in the project).',
  );
  process.exit(1);
}

if (screenshots) {
  // Taken afresh each time, so a view that is gone leaves no old picture behind.
  for (const name of existsSync(pictures) ? readdirSync(pictures) : []) {
    if (name.endsWith('.png')) rmSync(join(pictures, name));
  }
  const status = run(['test', '-c', config, ...args]);
  if (status === 0) console.log(`\nThe pictures are in ${relative(root, pictures)}/.`);
  process.exit(status);
}

const asked = args.some((arg) => arg.startsWith('--update-snapshots') || arg === '-u');
const firstBaselines = !asked && (!existsSync(baselines) || readdirSync(baselines).length === 0);
if (firstBaselines) {
  console.log(
    `No screenshot baselines for ${process.platform} yet: this run writes them to\n` +
      `${relative(root, baselines)}/ instead of comparing. Look at them, commit them, and the\n` +
      'next run compares against them.\n',
  );
}

const status = run([
  'test',
  '-c',
  config,
  ...(firstBaselines ? ['--update-snapshots=missing'] : []),
  ...args,
]);
if (status !== 0) {
  console.error(
    '\nA journey failed. Each failure ran once more with a trace; open one with\n' +
      '`npx playwright show-trace test-results/e2e/<test>/trace.zip`.',
  );
}
process.exit(status);
