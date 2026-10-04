// The gates. `npm run ci` runs all of them; GitHub Actions runs the same script, so a green
// run here means a green run there.
//
//   node scripts/ci.mjs                 every gate
//   node scripts/ci.mjs --only a,b      just the named gates (the OS matrix uses this)
//   node scripts/ci.mjs --list          print the gate names
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = (name) => join(root, 'node_modules', name);
const node = process.execPath;

/**
 * Gates whose script does not exist yet. The list only ever shrinks: the milestone that adds
 * a script removes its name here in the same commit. A gate that is not on this list always
 * runs, so deleting or renaming its script later fails the run instead of quietly skipping it.
 */
const NOT_BUILT_YET = new Set(['web', 'e2e']);

/**
 * Each gate: a name, what it proves, the command, and the file whose arrival means it is
 * built. A gate with `home` runs Clara with a CLARA_HOME of its own, removed afterwards, so the
 * run never writes to the machine's real one (the CLI keeps its cache there, D-042).
 */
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
  {
    name: 'portable',
    what: 'The portable library compiles without Node or DOM types',
    cmd: [node, bin('typescript/bin/tsc'), '-p', 'tsconfig.portable.json', '--noEmit'],
  },
  {
    name: 'scripts',
    what: 'The build and gate scripts type-check',
    cmd: [node, bin('typescript/bin/tsc'), '-p', 'tsconfig.scripts.json', '--noEmit'],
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
    needs: 'scripts/build-web.mjs',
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
    needs: 'scripts/docs.mjs',
  },
  {
    name: 'doctor',
    what: "clara doctor on Clara's own board",
    cmd: [node, 'dist/cli.js', 'doctor'],
    needs: '.clara/config.json',
    home: true,
  },
  {
    name: 'e2e',
    what: 'Browser journeys and accessibility',
    cmd: [node, 'scripts/e2e.mjs'],
    needs: 'scripts/e2e.mjs',
  },
];

const argv = process.argv.slice(2);
if (argv.includes('--list')) {
  for (const gate of gates) console.log(`${gate.name.padEnd(10)} ${gate.what}`);
  process.exit(0);
}
const pick = (flag) => {
  const at = argv.indexOf(flag);
  if (at === -1) return null;
  const names = new Set((argv[at + 1] ?? '').split(',').filter(Boolean));
  if (names.size === 0) {
    console.error(
      `${flag} needs gate names, such as ${flag} lint,test. Run with --list to see them.`,
    );
    process.exit(2);
  }
  return names;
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
  if (NOT_BUILT_YET.has(gate.name)) {
    if (existsSync(join(root, gate.needs))) {
      console.error(
        `${gate.needs} exists, so the "${gate.name}" gate is built. Remove it from NOT_BUILT_YET in scripts/ci.mjs.`,
      );
      results.push({ name: gate.name, status: 'FAILED', ms: 0 });
      break;
    }
    results.push({ name: gate.name, status: 'not built yet', ms: 0 });
    continue;
  }
  console.log(`\n▸ ${gate.name}: ${gate.what}`);
  const started = Date.now();
  const [command, ...args] = gate.cmd;
  const home = gate.home ? mkdtempSync(join(tmpdir(), 'clara-ci-home-')) : undefined;
  const env = home ? { ...process.env, CLARA_HOME: home } : process.env;
  const run = spawnSync(command, args, { cwd: root, stdio: 'inherit', env });
  if (home) rmSync(home, { recursive: true, force: true });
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
if (!results.some((r) => r.status === 'passed')) {
  console.error('\nNo gate ran.');
  process.exit(2);
}
console.log('\nAll gates passed.');
