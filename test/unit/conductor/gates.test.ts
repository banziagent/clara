import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CheckRun, runChecks, TAIL_CHARS, tailOf } from '../../../library/conductor/gates.js';
import type { Check } from '../../../library/model/types.js';
import { fc } from '../../helpers/property.js';
import { tempDir } from '../../helpers/tmp.js';

/** A check that runs a short Node script, the same on every system. */
const node = (name: string, script: string, timeout_s = 60): Check => ({
  name,
  run: `"${process.execPath}" -e ${JSON.stringify(script)}`,
  timeout_s,
});

const env = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT };

/** A clock that moves 250 ms each time it is read. */
function steppingClock() {
  let now = 0;
  return () => {
    now += 250;
    return now;
  };
}

describe('runChecks', () => {
  it('runs every check in order, in the checkout, and keeps going after a failure', async () => {
    const cwd = tempDir();
    const started: string[] = [];
    const finished: string[] = [];
    const results = await runChecks(
      [
        node('first', "console.log('one'); console.error('warned')"),
        node('second', "console.log('two'); process.exit(3)"),
        node('third', 'console.log(process.cwd())'),
      ],
      {
        cwd,
        env,
        now: steppingClock(),
        onStart: (check) => started.push(check.name),
        onResult: (result) => finished.push(result.name),
      },
    );
    expect(started).toEqual(['first', 'second', 'third']);
    expect(finished).toEqual(['first', 'second', 'third']);
    expect(results.map((r) => [r.name, r.passed, r.exit_code])).toEqual([
      ['first', true, 0],
      ['second', false, 3],
      ['third', true, 0],
    ]);
    expect(results[0]?.tail).toContain('one');
    expect(results[0]?.tail).toContain('warned');
    expect(results[1]?.tail).toBe('two');
    expect(results[2]?.tail).toContain(cwd.split(/[\\/]/).at(-1));
    // Each check read the clock once as it started and once as it ended.
    for (const result of results) expect(result.duration_ms).toBe(250);
  });

  it('runs nothing for no checks', async () => {
    expect(await runChecks([], { cwd: tempDir(), env })).toEqual([]);
  });

  it('gives the check the environment it was given, and no more', async () => {
    const [result] = await runChecks(
      [node('env', 'console.log(process.env.CLARA_TICKET + " " + (process.env.SECRET ?? "none"))')],
      { cwd: tempDir(), env: { ...env, CLARA_TICKET: 'WEB-4', SECRET: undefined } },
    );
    expect(result?.tail).toBe('WEB-4 none');
  });

  it('stops a check at its timeout and says so', async () => {
    const [result] = (await runChecks([node('slow', 'setInterval(() => {}, 1000)', 1)], {
      cwd: tempDir(),
      env,
      graceMs: 200,
    })) as [CheckRun];
    expect(result.passed).toBe(false);
    expect(result.exit_code).toBeNull();
    expect(result.tail).toContain('Stopped after 1 s, the timeout of this check.');
  });

  it('fails a check that cannot start, and says why', async () => {
    const missing = join(tempDir(), 'gone');
    const [result] = (await runChecks([node('nowhere', 'process.exit(0)')], {
      cwd: missing,
      env,
    })) as [CheckRun];
    expect(result.passed).toBe(false);
    expect(result.exit_code).toBeNull();
    expect(result.tail).toContain('Could not start');
  });

  it('keeps the end of a long output, not all of it', async () => {
    const [result] = (await runChecks(
      [
        node(
          'noisy',
          "for (let i = 0; i < 20000; i++) console.log('line ' + i); console.log('summary')",
        ),
      ],
      { cwd: tempDir(), env },
    )) as [CheckRun];
    expect(result.passed).toBe(true);
    expect(result.tail.length).toBeLessThanOrEqual(TAIL_CHARS);
    expect(result.tail.endsWith('summary')).toBe(true);
    expect(result.tail).not.toContain('line 0\n');
  });
});

describe('tailOf', () => {
  it('trims the trailing space and keeps short text whole', () => {
    expect(tailOf('ok\n\n  ')).toBe('ok');
    expect(tailOf('')).toBe('');
  });

  it('cuts at a line break near the cut, so the first line is whole', () => {
    const text = `${'a'.repeat(50)}\nfirst whole line\n${'b'.repeat(80)}`;
    expect(tailOf(text, 100)).toBe(`first whole line\n${'b'.repeat(80)}`);
  });

  it('cuts mid-line when there is no break near the cut', () => {
    const text = 'x'.repeat(500);
    expect(tailOf(text, 100)).toBe('x'.repeat(100));
  });

  it('never returns more than it may, and always ends as the text does', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 600 }), fc.integer({ min: 1, max: 300 }), (text, max) => {
        const tail = tailOf(text, max);
        const trimmed = text.replace(/\s+$/, '');
        return tail.length <= max && trimmed.endsWith(tail);
      }),
    );
  });
});
