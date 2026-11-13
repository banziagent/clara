/**
 * Demo 1's template (templates/demo): its script reads, every file it names is there and
 * every file there is used, each agent reads only what its worktree holds, and the project
 * it builds is real: its tests pass at the start and the end, and LED-5's first try fails
 * them, as the script says it does.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEMO_PROJECT,
  DEMO_SCRIPT,
  DEMO_WORK,
  type DemoScript,
  type DemoTicket,
  parseDemoScript,
  workFile,
} from '../../library/conductor/demo-script.js';
import { tempDir } from '../helpers/tmp.js';

const TEMPLATE = resolve(import.meta.dirname, '../../templates/demo');
const script: DemoScript = parseDemoScript(readFileSync(join(TEMPLATE, DEMO_SCRIPT), 'utf8'));
const scripted = script.tickets.filter((ticket) => ticket.script !== undefined);

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split('\\').join('/'));
}

/** Every ticket the ticket waits for, however far back. */
function waitsFor(ticket: DemoTicket): Set<string> {
  const found = new Set<string>();
  const visit = (id: string) => {
    for (const each of script.tickets.find((t) => t.id === id)?.depends_on ?? []) {
      if (!found.has(each)) {
        found.add(each);
        visit(each);
      }
    }
  };
  visit(ticket.id);
  return found;
}

/** The project's files a ticket's agent writes, over all its calls. */
function writes(ticket: DemoTicket): string[] {
  return (ticket.script?.calls ?? []).flatMap((call) =>
    call.steps.flatMap((step) => ('write' in step ? [step.write] : [])),
  );
}

/** The project with the given work folders copied over it, in order, and its tests run. */
function test(folders: string[]): { passed: boolean; output: string } {
  const dir = tempDir('clara-ledger-');
  cpSync(join(TEMPLATE, DEMO_PROJECT), dir, { recursive: true });
  for (const folder of folders) {
    cpSync(join(TEMPLATE, DEMO_WORK, folder), dir, { recursive: true });
  }
  // TAP whatever the Node: from 23 the runner's default report is another, for a terminal.
  const ran = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { passed: ran.status === 0, output: `${ran.stdout}${ran.stderr}` };
}

describe('the demo’s template', () => {
  it('has the file each write copies, and no file no write copies', () => {
    const used = new Set<string>();
    for (const ticket of scripted) {
      for (const call of ticket.script?.calls ?? []) {
        for (const step of call.steps) {
          if (!('write' in step)) continue;
          const file = workFile(ticket.id, step);
          expect(existsSync(join(TEMPLATE, file)), file).toBe(true);
          used.add(file);
        }
      }
    }
    const shipped = files(join(TEMPLATE, DEMO_WORK)).map((file) => `${DEMO_WORK}/${file}`);
    expect(shipped.sort()).toEqual([...used].sort());
  });

  it('has each agent read only what its worktree holds by then', () => {
    const project = new Set(files(join(TEMPLATE, DEMO_PROJECT)));
    for (const ticket of scripted) {
      const there = new Set(project);
      for (const id of waitsFor(ticket)) {
        for (const file of writes(script.tickets.find((t) => t.id === id) as DemoTicket)) {
          there.add(file);
        }
      }
      for (const call of ticket.script?.calls ?? []) {
        for (const step of call.steps) {
          if ('read' in step)
            expect(there.has(step.read), `${ticket.id} reads ${step.read}`).toBe(true);
          if ('write' in step) there.add(step.write);
        }
      }
    }
  });

  it('has two tickets change the same file only when one waits for the other', () => {
    for (const [index, ticket] of scripted.entries()) {
      for (const other of scripted.slice(index + 1)) {
        const shared = writes(ticket).filter((file) => writes(other).includes(file));
        if (shared.length === 0) continue;
        const ordered = waitsFor(other).has(ticket.id) || waitsFor(ticket).has(other.id);
        expect(ordered, `${ticket.id} and ${other.id} both write ${shared.join(', ')}`).toBe(true);
      }
    }
  });

  it('ticks only criteria a ticket has, and commits only after writing', () => {
    for (const ticket of scripted) {
      for (const call of ticket.script?.calls ?? []) {
        let wrote = false;
        for (const step of call.steps) {
          if ('write' in step) wrote = true;
          if ('commit' in step) {
            expect(wrote, `${ticket.id} commits with nothing written`).toBe(true);
            wrote = false;
          }
          if ('checkpoint' in step) {
            for (const n of step.checkpoint.done) {
              expect(n, `${ticket.id} ticks criterion ${n}`).toBeLessThanOrEqual(
                ticket.criteria.length,
              );
            }
          }
        }
        expect(wrote, `${ticket.id} leaves a write uncommitted`).toBe(false);
      }
    }
  });

  it('builds a project whose tests pass before the work and after it', { timeout: 60_000 }, () => {
    expect(test([]).passed).toBe(true);
    const done = test(['LED-2', 'LED-3', 'LED-4', 'LED-5.first', 'LED-5', 'LED-6']);
    expect(done.output).toMatch(/^# fail 0$/m);
    expect(done.output).toMatch(/^# pass [1-9]/m);
    expect(done.passed).toBe(true);
  });

  it('fails LED-5’s first try on the sum, as its agent says when it tries again', () => {
    const first = test(['LED-3', 'LED-5.first']);
    expect(first.passed).toBe(false);
    expect(first.output).toContain('33');
    const again = script.tickets.find((ticket) => ticket.id === 'LED-5')?.script?.calls[1];
    expect(again?.steps[0]).toMatchObject({ say: expect.stringContaining('[33, 33, 33]') });
  });
});
