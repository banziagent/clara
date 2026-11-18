/**
 * The entry point of Clara's composite action (D-133): its script, run by bash as the runner runs
 * it, with stand-ins for npx and npm that write down how they were called. It runs the mode asked
 * for at the version the action's commit holds, or the one named, or the checkout's own build; it
 * refuses a mode or a version that is not one, and no input ever runs as a command.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { tempDir } from '../helpers/tmp.js';

const root = resolve(import.meta.dirname, '../..');
const action = parse(readFileSync(join(root, 'action', 'action.yml'), 'utf8')) as {
  inputs: Record<string, { default?: string }>;
  runs: { steps: { id?: string; run?: string }[] };
};
const script = action.runs.steps.find((step) => step.id === 'clara')?.run as string;

/** Writes a stand-in for `name` that logs its arguments, one call per line, as JSON. */
function standIn(bin: string, name: string, log: string): void {
  const path = join(bin, name);
  writeFileSync(
    path,
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(name)}, ...process.argv.slice(2)]) + '\\n');\n`,
  );
  chmodSync(path, 0o755);
}

interface Ran {
  code: number | null;
  out: string;
  calls: string[][];
  workspace: string;
}

/** Runs the script with these inputs over the action's defaults. */
function runAction(inputs: Record<string, string>): Ran {
  const place = tempDir('clara-action-entry-');
  const bin = join(place, 'bin');
  const workspace = join(place, 'workspace');
  const actionPath = join(place, 'clara', 'action');
  mkdirSync(bin);
  mkdirSync(join(workspace, 'dist'), { recursive: true });
  mkdirSync(actionPath, { recursive: true });
  writeFileSync(join(place, 'clara', 'package.json'), JSON.stringify({ version: '1.4.2' }));
  const log = join(place, 'calls.jsonl');
  standIn(bin, 'npx', log);
  standIn(bin, 'npm', log);
  // The checkout's own build, as `npm run build` would leave it.
  writeFileSync(
    join(workspace, 'dist', 'cli.js'),
    `require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(['dist/cli.js', ...process.argv.slice(2)]) + '\\n');\n`,
  );
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ type: 'commonjs' }));
  const defaults = Object.fromEntries(
    Object.entries(action.inputs).map(([name, input]) => [name, input.default ?? '']),
  );
  const values = { ...defaults, ...inputs };
  const result = spawnSync('bash', ['-e', '-c', script], {
    cwd: workspace,
    encoding: 'utf8',
    env: {
      PATH: `${bin}${delimiter}${resolve(process.execPath, '..')}${delimiter}/usr/bin${delimiter}/bin`,
      MODE: values.mode,
      VERSION: values.version,
      ACTION_PATH: actionPath,
      DIGEST: values.digest,
      SINCE: values.since,
      OUT: values.out,
      MAX: values.max,
    },
  });
  const calls = existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as string[])
    : [];
  return { code: result.status, out: `${result.stdout}${result.stderr}`, calls, workspace };
}

describe.skipIf(process.platform === 'win32')("the composite action's script", () => {
  it("runs the mode at the version the action's commit holds", () => {
    const ran = runAction({ mode: 'sync' });
    expect(ran.code).toBe(0);
    expect(ran.calls).toEqual([['npx', '--yes', 'clara-ipm@1.4.2', 'github', 'action', 'sync']]);
  });

  it('runs the version named, with the flags of its mode', () => {
    expect(runAction({ mode: 'digest', version: '2.0.0', digest: 'sprint' }).calls).toEqual([
      [
        'npx',
        '--yes',
        'clara-ipm@2.0.0',
        'github',
        'action',
        'digest',
        '--digest',
        'sprint',
        '--since',
        '24h',
      ],
    ]);
    expect(runAction({ mode: 'publish' }).calls[0]?.slice(3)).toEqual([
      'github',
      'action',
      'publish',
      '--out',
      '_site',
    ]);
    expect(runAction({ mode: 'work' }).calls[0]?.slice(3)).toEqual(['github', 'action', 'work']);
    expect(runAction({ mode: 'work', max: '3' }).calls[0]?.slice(3)).toEqual([
      'github',
      'action',
      'work',
      '--max',
      '3',
    ]);
  });

  it('builds and runs the checkout itself for workspace', () => {
    const ran = runAction({ mode: 'validate', version: 'workspace' });
    expect(ran.code).toBe(0);
    expect(ran.calls).toEqual([
      ['npm', 'ci', '--ignore-scripts', '--no-fund', '--no-audit'],
      ['npm', 'run', '--silent', 'build'],
      ['dist/cli.js', 'github', 'action', 'validate'],
    ]);
  });

  it('refuses a mode that is not one, running nothing', () => {
    const ran = runAction({ mode: 'sync; touch pwned' });
    expect(ran.code).toBe(2);
    expect(ran.out).toContain('::error::The mode must be validate, sync, work, publish or digest.');
    expect(ran.calls).toEqual([]);
    expect(existsSync(join(ran.workspace, 'pwned'))).toBe(false);
  });

  it('refuses a version that is not one npm publishes, running nothing', () => {
    for (const version of ['1.0.0; touch pwned', '$(touch pwned)', '../evil']) {
      const ran = runAction({ mode: 'sync', version });
      expect(ran.code).toBe(2);
      expect(ran.calls).toEqual([]);
      expect(existsSync(join(ran.workspace, 'pwned'))).toBe(false);
    }
  });

  it('passes text inputs on as they are, never as commands', () => {
    const ran = runAction({ mode: 'digest', digest: '$(touch pwned)', since: '`touch pwned`' });
    expect(ran.code).toBe(0);
    expect(ran.calls[0]).toEqual([
      'npx',
      '--yes',
      'clara-ipm@1.4.2',
      'github',
      'action',
      'digest',
      '--digest',
      '$(touch pwned)',
      '--since',
      '`touch pwned`',
    ]);
    expect(existsSync(join(ran.workspace, 'pwned'))).toBe(false);
  });
});
