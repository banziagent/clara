/**
 * D15: "Secrets never enter the repo, logs, fixtures or docs." A check's output goes into the
 * activity log, which is committed and pushed, and a failing test often prints its
 * environment. These tests run real checks that print tokens and look for them everywhere
 * Clara writes or prints.
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';

const AGENT = ['--as', 'agent:claude'];

// Made up, in the shapes their issuers use. None is or was a real secret.
const SECRETS = {
  GITHUB_TOKEN: 'ghp_FAKE0123456789abcdefFAKE0123456789',
  NPM_TOKEN: 'npm_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12',
  DATABASE_PASSWORD: 'no-shape-at-all-but-a-secret-name',
};
/** A key in output with no variable behind it, found by its shape alone. */
const PRINTED = 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE';

/** A node command that prints `script`'s output and exits with `code`. */
function check(name: string, script: string, code: number): { name: string; run: string } {
  const body = `${script}; process.exit(${code})`.replaceAll('"', '\\"');
  return { name, run: `"${process.execPath}" -e "${body}"` };
}

/** Every file under `dir`, read as text. */
function everything(dir: string): string {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => join(dir, path))
    .filter((path) => fs.statSync(path).isFile())
    .map((path) => fs.readFileSync(path, 'utf8'))
    .join('\n');
}

describe('secrets in what a check prints (D15)', () => {
  it('keeps none of them in the board or the output, from a passing or a failing check', async () => {
    const s = cliSession({ git: true });
    // The key is put together as the check runs, so it is in the output and not in the config.
    const dump = `console.log(JSON.stringify(process.env)); console.log('key ' + '${PRINTED.slice(0, 5)}' + '${PRINTED.slice(5)}')`;
    await s.ok(['init', '--yes', '--key', 'WEB']);
    await s.ok([
      'config',
      'checks',
      JSON.stringify([
        check('lint', dump, 0),
        check('test', `${dump}; console.log('2 failed')`, 1),
      ]),
    ]);
    await s.ok(['trust', '--yes']);
    await s.ok(['add', 'Sign-in links']);
    s.git('add', '.');
    s.git('commit', '-q', '-m', 'board');
    await s.ok(['claim', '1', ...AGENT]);
    s.git('commit', '-q', '-am', 'claim');

    const outputs: string[] = [];
    for (const args of [
      ['verify', '1'],
      ['verify', '1', '--json'],
      ['complete', '1', 'Done', ...AGENT],
    ]) {
      const result = await s.clara(args, { env: SECRETS });
      expect(result.code, `clara ${args.join(' ')}`).not.toBe(0);
      outputs.push(result.out, result.err);
    }
    // The failing check's output is kept and shown, so the person can see what went wrong.
    const shown = outputs.join('\n');
    expect(shown).toContain('2 failed');
    expect(shown).toContain('[hidden]');

    const board = everything(join(s.dir, '.clara'));
    expect(board).toContain('2 failed');
    for (const secret of [...Object.values(SECRETS), PRINTED]) {
      expect(board, 'the board').not.toContain(secret);
      expect(shown, 'the output').not.toContain(secret);
    }
    // A passing check keeps no output at all: nothing in it is needed to read the result.
    const log = board.split('\n').filter((line) => line.includes('"verified"'));
    expect(log.length).toBeGreaterThan(0);
    for (const line of log) {
      const { data } = JSON.parse(line) as { data: { results: { name: string; tail: string }[] } };
      expect(data.results.find((result) => result.name === 'lint')?.tail).toBe('');
    }
  });
});
