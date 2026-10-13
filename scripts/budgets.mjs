// Measures the budgets from the brief (C2) against the built package and fails when one is
// broken. Timings take the best of several runs, because a busy machine only ever makes a
// run slower. Numbers are printed and, with --write, saved for docs/BENCHMARKS.md.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'dist', 'cli.js');
if (!existsSync(cli)) {
  console.error('dist/cli.js is missing. Run `npm run build` first.');
  process.exit(1);
}

const rows = [];
/**
 * `enforced: false` reports a measurement without failing the run; `note` says why.
 * @param {string} name
 * @param {number} value
 * @param {number} limit
 * @param {string} unit
 * @param {{ enforced?: boolean, note?: string }} [options]
 */
const record = (name, value, limit, unit, { enforced = true, note } = {}) => {
  rows.push({ name, value, limit, unit, ok: value <= limit, enforced, note });
};

function bestOf(times, fn) {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times; i++) {
    const started = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - started) / 1e6);
  }
  return best;
}

// 1. Cold start of `clara --version`. Node's own start-up, and git's, which `clara list` asks
// for the user's name, are printed alongside: they set the floor the budgets stand on.
const nodeFloor = bestOf(15, () => spawnSync(process.execPath, ['-e', '0']));
const gitFloor = bestOf(5, () => spawnSync('git', ['config', 'user.name'], { windowsHide: true }));
const version = bestOf(15, () => {
  const run = spawnSync(process.execPath, [cli, '--version']);
  if (run.status !== 0) throw new Error(`clara --version exited ${run.status}: ${run.stderr}`);
});
record('clara --version cold start', version, 100, 'ms');

// 2. Packed tarball size.
const pack = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd: root,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
if (pack.status !== 0) throw new Error(`npm pack failed: ${pack.stderr}`);
const packed = JSON.parse(pack.stdout)[0];
record('Packed npm tarball', packed.size / (1024 * 1024), 3, 'MB');

// 3. Budgets that need the library (added by the milestones that build them).
const extra = join(root, 'scripts', 'budgets-library.mjs');
if (existsSync(extra)) {
  const mod = await import(pathToFileURL(extra).href);
  await mod.measure({ root, cli, record, bestOf });
}

function verdict(row) {
  const word = row.ok ? 'ok' : row.enforced ? 'OVER BUDGET' : 'over';
  return row.note === undefined ? word : `${word}, ${row.note}`;
}

console.log(
  `node itself starts in ${nodeFloor.toFixed(1)} ms on this machine, and git config in ${gitFloor.toFixed(1)} ms\n`,
);
console.log('Budget                                   Measured      Limit');
for (const row of rows) {
  const measured = `${row.value.toFixed(row.unit === 'MB' ? 2 : 1)} ${row.unit}`;
  console.log(
    `${row.name.padEnd(40)} ${measured.padEnd(13)} ${row.limit} ${row.unit}  ${verdict(row)}`,
  );
}
if (process.argv.includes('--write')) {
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(
    join(root, 'dist', 'budgets.json'),
    `${JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, nodeFloorMs: nodeFloor, gitFloorMs: gitFloor, rows }, null, 2)}\n`,
  );
}
if (rows.some((row) => !row.ok && row.enforced)) process.exit(1);
