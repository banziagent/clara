// The gates. `npm run ci` runs all of them; GitHub Actions runs the same script, so a green
// run here means a green run there.
//
//   node scripts/ci.mjs                 every gate
//   node scripts/ci.mjs --only a,b      just the named gates (the OS matrix uses this)
//   node scripts/ci.mjs --list          print the gate names
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = (name) => join(root, 'node_modules', name);
const node = process.execPath;

/** Each gate: a name, what it proves, and the command. A gate whose `when` is false is skipped. */
const gates = [
  {
    name: 'lint',
    what: 'Biome lint and format',
    cmd: [node, bin('@biomejs/biome/bin/biome'), 'ci', '.'],
  },
  {
    name: 'typecheck',
    what: 'TypeScript, strict',
    cmd: [node, bin('typescript/bin/tsc'), '-p', 'tsconfig.json', '--noEmit'],
  },
  { name: 'build', what: 'Bundles and type declarations', cmd: [node, 'scripts/build.mjs'] },
  {
    name: 'test',
    what: 'Unit, property and integration tests',
    cmd: [node, bin('vitest/vitest.mjs'), 'run'],
  },
  {
    name: 'coverage',
    what: 'Tests with the library coverage gate',
    cmd: [node, bin('vitest/vitest.mjs'), 'run', '--coverage'],
  },
  {
    name: 'web',
    what: 'Web app build and bundle size gate',
    cmd: [node, 'scripts/build-web.mjs', '--check'],
    when: () => existsSync(join(root, 'scripts/build-web.mjs')),
  },
  { name: 'budgets', what: 'Performance and size budgets', cmd: [node, 'scripts/budgets.mjs'] },
  {
    name: 'package',
    what: 'Pack, install into an empty folder, run',
    cmd: [node, 'scripts/pack-smoke.mjs'],
  },
  {
    name: 'docs',
    what: 'Generated docs are current',
    cmd: [node, 'scripts/docs.mjs', '--check'],
    when: () => existsSync(join(root, 'scripts/docs.mjs')),
  },
  {
    name: 'doctor',
    what: "clara doctor on Clara's own board",
    cmd: [node, 'dist/cli.js', 'doctor'],
    when: () => existsSync(join(root, '.clara/config.json')),
  },
  {
    name: 'e2e',
    what: 'Browser journeys and accessibility',
    cmd: [node, 'scripts/e2e.mjs'],
    when: () => existsSync(join(root, 'scripts/e2e.mjs')),
  },
];

const argv = process.argv.slice(2);
if (argv.includes('--list')) {
  for (const gate of gates) console.log(`${gate.name.padEnd(10)} ${gate.what}`);
  process.exit(0);
}
const pick = (flag) => {
  const at = argv.indexOf(flag);
  return at === -1 ? null : new Set((argv[at + 1] ?? '').split(',').filter(Boolean));
};
const only = pick('--only');
const skip = pick('--skip') ?? new Set();
// `coverage` runs the same tests as `test` with a gate on top, so a full run needs only one.
if (!only) skip.add('test');
for (const name of [...(only ?? []), ...skip]) {
  if (!gates.some((gate) => gate.name === name)) {
    console.error(`Unknown gate "${name}". Run with --list to see the names.`);
    process.exit(2);
  }
}

const results = [];
for (const gate of gates) {
  if (only ? !only.has(gate.name) : skip.has(gate.name)) continue;
  if (gate.when && !gate.when()) {
    results.push({ name: gate.name, status: 'not built yet', ms: 0 });
    continue;
  }
  console.log(`\n▸ ${gate.name}: ${gate.what}`);
  const started = Date.now();
  const [command, ...args] = gate.cmd;
  const run = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: process.env });
  const ms = Date.now() - started;
  const ok = run.status === 0;
  results.push({ name: gate.name, status: ok ? 'passed' : 'FAILED', ms });
  if (!ok) break;
}

console.log('\nGate        Result          Time');
for (const r of results) {
  console.log(
    `${r.name.padEnd(11)} ${r.status.padEnd(15)} ${r.ms ? `${(r.ms / 1000).toFixed(1)} s` : ''}`,
  );
}
const failed = results.find((r) => r.status === 'FAILED');
if (failed) {
  console.error(`\nThe "${failed.name}" gate failed. Fix it and run \`npm run ci\` again.`);
  process.exit(1);
}
console.log('\nAll gates passed.');
