import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type CheckRun,
  LEFT_RUNNING,
  runChecks,
  STOPPED_NOTE,
  TAIL_CHARS,
  tailOf,
} from '../../../library/conductor/gates.js';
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

  it('stops waiting once a check has ended, while something it started holds its output', async () => {
    const cwd = tempDir();
    // The program it leaves behind is a session of its own, out of reach of the check's
    // process group, so only the runner's own wait can end the run.
    const script = [
      "const { spawn } = require('node:child_process')",
      "const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] })",
      "require('node:fs').writeFileSync('left.pid', String(left.pid))",
      'left.unref()',
      "console.log('started a server')",
    ].join('; ');
    try {
      const started = Date.now();
      const [result] = (await runChecks([node('leaves', script)], {
        cwd,
        env,
        drainMs: 100,
      })) as [CheckRun];
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(result.passed).toBe(true);
      expect(result.exit_code).toBe(0);
      expect(result.tail).toBe(`started a server\n\n${LEFT_RUNNING}`);
    } finally {
      try {
        process.kill(Number(readFileSync(join(cwd, 'left.pid'), 'utf8')));
      } catch {
        // It never started, or has ended.
      }
    }
  });

  it('says nothing about a check that ends with everything it started', async () => {
    const [result] = (await runChecks([node('tidy', "console.log('done')")], {
      cwd: tempDir(),
      env,
      drainMs: 5_000,
    })) as [CheckRun];
    expect(result.tail).toBe('done');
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

describe('runChecks, stopped', () => {
  it('interrupts the check going, runs no more, and says why', async () => {
    const controller = new AbortController();
    const dir = tempDir();
    const going = runChecks(
      [
        node('hangs', "require('fs').writeFileSync('started', ''); setInterval(() => {}, 1000)"),
        node('never', "require('fs').writeFileSync('never', '')"),
      ],
      { cwd: dir, env, graceMs: 200, signal: controller.signal },
    );
    while (!existsSync(join(dir, 'started'))) await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const results = await going;
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: 'hangs', passed: false, exit_code: null });
    expect(results[0]?.tail).toContain(STOPPED_NOTE);
    expect(existsSync(join(dir, 'never'))).toBe(false);
  });

  it('ends a check that ignores the interrupt', async () => {
    const controller = new AbortController();
    const dir = tempDir();
    const going = runChecks(
      [
        node(
          'stubborn',
          "process.on('SIGINT', () => {}); require('fs').writeFileSync('started', ''); setInterval(() => {}, 1000)",
        ),
      ],
      { cwd: dir, env, graceMs: 200, signal: controller.signal },
    );
    while (!existsSync(join(dir, 'started'))) await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const [result] = (await going) as [CheckRun];
    expect(result.passed).toBe(false);
    expect(result.tail).toContain(STOPPED_NOTE);
  });

  it('runs nothing once already stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    const dir = tempDir();
    const results = await runChecks([node('never', "require('fs').writeFileSync('never', '')")], {
      cwd: dir,
      env,
      signal: controller.signal,
    });
    expect(results).toEqual([]);
    expect(existsSync(join(dir, 'never'))).toBe(false);
  });
});
