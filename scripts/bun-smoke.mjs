// Proves the built CLI runs under Bun, not just Node. Bun is not required to develop Clara:
// without it this script reports that and exits 0, unless --require is given (CI does).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const cli = join(root, 'dist', 'cli.js');
const required = process.argv.includes('--require');

const probe = spawnSync('bun', ['--version'], { encoding: 'utf8' });
if (probe.status !== 0) {
  if (required) {
    console.error('Bun is not installed, and --require was given.');
    process.exit(1);
  }
  console.log('Bun is not installed here; skipped. CI runs this check.');
  process.exit(0);
}
if (!existsSync(cli)) {
  console.error('dist/cli.js is missing. Run `npm run build` first.');
  process.exit(1);
}

function bun(args, options = {}) {
  const run = spawnSync('bun', [cli, ...args], { encoding: 'utf8', ...options });
  return { code: run.status, out: run.stdout.trim(), err: run.stderr.trim() };
}

console.log(`bun ${probe.stdout.trim()}`);
const version = bun(['--version']);
if (version.code !== 0 || version.out !== pkg.version) {
  console.error(
    `bun dist/cli.js --version -> exit ${version.code}, "${version.out}" ${version.err}`,
  );
  process.exit(1);
}
console.log(`bun dist/cli.js --version -> ${version.out}`);

const unknown = bun(['no-such-command']);
if (unknown.code !== 2) {
  console.error(`an unknown command should exit 2 under Bun, got ${unknown.code}`);
  process.exit(1);
}
console.log('unknown command -> exit 2');

// Later milestones add a full ticket lifecycle here.
const extra = join(root, 'scripts', 'bun-smoke-extra.mjs');
if (existsSync(extra)) {
  const mod = await import(pathToFileURL(extra).href);
  await mod.check({ bun, root });
}
console.log('Bun smoke test passed');
