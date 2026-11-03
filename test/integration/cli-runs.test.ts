/**
 * `clara runs`, `clara logs` and `clara stop` (D4, D8): the runs on this machine, what one did,
 * and stopping one from another terminal. The runs are real ones: the fake agent of E1 behind
 * the real Claude Code adapter, started with `clara start`.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askStore } from '../../library/conductor/asks.js';
import { runStore } from '../../library/conductor/runs.js';
import type { Ask } from '../../library/model/ask.js';
import type { RunRecord } from '../../library/model/run.js';
import { diskLocalStore } from '../../library/storage/fs.js';
import type { FakeAgentMode } from '../helpers/agents.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Board {
  s: CliSession;
  clara(args: string[], mode?: FakeAgentMode): ReturnType<CliSession['clara']>;
  runs(): Promise<RunRecord[]>;
  /** Waits for a run of the ticket that is going and has said something. */
  going(ticket: string): Promise<RunRecord>;
}

async function board(): Promise<Board> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  const home = tempDir('clara-runs-');
  const env = { CLARA_HOME: home };
  await s.ok(['init', '--yes', '--key', 'APP'], { env });
  await s.ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])], { env });
  await s.ok(
    [
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
    ],
    { env },
  );
  await s.ok(['add', 'Store the sign-in tokens'], { env });
  await s.ok(['trust', '--yes'], { env });
  const clara: Board['clara'] = (args, mode = 'succeed') =>
    s.clara(args, {
      env: { ...env, FAKE_AGENT_MODE: mode, FAKE_AGENT_LOG: join(home, 'fake-agent.jsonl') },
    });
  const store = runStore(diskLocalStore(join(s.dir, '.clara')));
  const runs = async () => (await store.list()).runs;
  return {
    s,
    clara,
    runs,
    async going(ticket) {
      for (;;) {
        const run = (await runs()).find((each) => each.ticket === ticket);
        // The record counts the events when an attempt ends; the log has them as they come.
        if (
          run !== undefined &&
          run.state !== 'finished' &&
          (await store.events(run.id)).length > 0
        ) {
          return run;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
  };
}

describe('clara runs, logs and stop', { timeout: 120_000 }, () => {
  it('lists the runs here, newest first, with the day’s spend', async () => {
    const b = await board();
    const none = await b.clara(['runs']);
    expect(none).toMatchObject({ code: 0, err: '' });
    expect(none.out).toContain('No runs on this machine yet.');

    await b.clara(['start', 'APP-1']);
    const [run] = await b.runs();
    const listed = await b.clara(['runs']);
    expect(listed.code).toBe(0);
    expect(listed.out).toMatch(/APP-1 +handed in +agent:claude +\d+ s +\$\d+\.\d\d +2026-/);
    expect(listed.out).toContain(run?.id as string);
    expect(listed.out).toContain('1 run.');
    expect(listed.out).toMatch(
      /Agents here spent \$\d+\.\d\d in the last 24 hours, of a \$\d+\.\d\d daily ceiling\./,
    );

    const json = JSON.parse((await b.clara(['runs', '1', '--json'])).out) as {
      runs: RunRecord[];
      total: number;
      day: { ceiling: number };
    };
    expect(json.runs.map((each) => [each.ticket, each.outcome])).toEqual([['APP-1', 'review']]);
    expect(json.total).toBe(1);
    expect(json.day.ceiling).toBeGreaterThan(0);
  });

  it('shows what the agent did, attempt by attempt, and its raw output masked with --raw', async () => {
    const b = await board();
    await b.clara(['start', 'APP-1']);
    const [run] = await b.runs();
    const logs = await b.clara(['logs', 'APP-1']);
    expect(logs).toMatchObject({ code: 0, err: '' });
    expect(logs.out).toContain(`APP-1 · agent:claude · run ${run?.id}`);
    expect(logs.out).toMatch(/\nAttempt 1 · starting\n/);
    expect(logs.out).toMatch(/\d\d:\d\d:\d\d · (Write|Edit|Bash)/);
    expect(logs.out).toMatch(/Checks on [0-9a-f]{12}\n {4}✓ test/);
    expect(logs.out).toMatch(/\nhanded in\n1 attempt, \d+ s, \$\d+\.\d\d/);
    // By id, the same run.
    expect((await b.clara(['logs', run?.id as string])).out).toBe(logs.out);

    const raw = await b.clara(['logs', 'APP-1', '--raw']);
    expect(raw.code).toBe(0);
    // The agent's own stream, a JSON object a line.
    expect(raw.out.split('\n')[0]).toMatch(/^\{"type":/);

    const json = JSON.parse((await b.clara(['logs', 'APP-1', '--json'])).out) as {
      run: RunRecord;
      events: { attempt: number; event: { type: string } }[];
    };
    expect(json.run.id).toBe(run?.id);
    expect(json.events.some((line) => line.event.type === 'tool')).toBe(true);
  });

  it('follows a run with -f until it ends', async () => {
    const b = await board();
    const started = b.clara(['start', 'APP-1']);
    await b.going('APP-1');
    const followed = await b.clara(['logs', 'APP-1', '-f']);
    expect(followed.code).toBe(0);
    expect(followed.out).toMatch(/\nhanded in\n1 attempt, /);
    expect((await started).code).toBe(0);
  });

  it('says when it cannot find the run', async () => {
    const b = await board();
    const missing = await b.clara(['logs', 'APP-1']);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('APP-1 has no runs on this machine.');
    const nonsense = await b.clara(['logs', '../etc']);
    expect(nonsense.code).toBe(2);
    expect(nonsense.err).toContain('is neither a run id nor a ticket id');
    const id = await b.clara(['stop', '01JD0Z6Q8X4T2V9K3M5N7P1R2S', '--json']);
    expect(id.code).toBe(1);
    expect(JSON.parse(id.err)).toMatchObject({ error: { code: 'NO_RUN' } });
  });

  it('stops a run from another terminal, and the ticket stays with the agent', async () => {
    const b = await board();
    const started = b.clara(['start', 'APP-1'], 'hang');
    await b.going('APP-1');
    const stopped = await b.clara(['stop', 'APP-1']);
    expect(stopped.err).toBe('');
    expect(stopped.code).toBe(0);
    expect(stopped.out).toContain("Asked APP-1's run to stop. Waiting for it to end…");
    expect(stopped.out).toMatch(/APP-1 stopped: ada-lovelace asked for the run to stop\./);
    const start = await started;
    expect(start.code).toBe(1);
    const [run] = await b.runs();
    expect(run).toMatchObject({ state: 'finished', outcome: 'stopped' });

    // It has ended: there is nothing left to stop.
    const again = await b.clara(['stop', 'APP-1']);
    expect(again.code).toBe(1);
    expect(again.err).toContain('APP-1 has no run going on this machine.');
    const byId = await b.clara(['stop', run?.id as string]);
    expect(byId.code).toBe(1);
    expect(byId.err).toContain('has ended already: stopped.');
  });

  it('shows what a run asks, and takes a person’s answer from another terminal', async () => {
    const b = await board();
    const asks = askStore(diskLocalStore(join(b.s.dir, '.clara')));
    const started = b.clara(['start', 'APP-1'], 'permission');
    const run = await b.going('APP-1');
    for (;;) {
      if ((await asks.waiting(run.id)).length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const listed = await b.clara(['runs']);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain('Waiting for you (1)');
    expect(listed.out).toContain('APP-1 asks Bash: curl -s https://example.com/schema.json');
    expect(listed.out).toContain('clara allow APP-1, or clara deny APP-1 "why"');
    const json = JSON.parse((await b.clara(['runs', '--json'])).out) as { waiting: Ask[] };
    expect(json.waiting.map((ask) => [ask.ticket, ask.tool])).toEqual([['APP-1', 'Bash']]);

    // The agent cannot answer for itself, even from its own shell.
    const own = await b.s.clara(['allow', 'APP-1'], { env: { CLARA_ACTOR: 'agent:claude' } });
    expect(own.code).toBe(3);
    expect(own.err).toContain('Only a person can answer a run that asked to use a tool.');

    const denied = await b.clara(['deny', 'APP-1', 'Use the fixture in test/data instead']);
    expect(denied).toMatchObject({ code: 0, err: '' });
    expect(denied.out).toMatch(
      /^denied Bash: curl -s https:\/\/example\.com\/schema\.json by ada-lovelace\n$/,
    );
    const start = await started;
    expect(start.code).toBe(0);
    expect(start.out).toContain('asks Bash: curl -s https://example.com/schema.json');
    expect(start.out).toMatch(/denied Bash: curl .* by ada-lovelace/);
    const [answered] = await asks.list(run.id);
    expect(answered?.answer).toMatchObject({
      allow: false,
      by: 'ada-lovelace',
      note: 'Use the fixture in test/data instead',
    });

    // Nothing is left to answer.
    const again = await b.clara(['allow', 'APP-1']);
    expect(again.code).toBe(1);
    expect(again.err).toContain('No question from a run on APP-1 is waiting for an answer.');
  });

  it('closes a run whose conductor is gone as crashed', async () => {
    const b = await board();
    await b.clara(['start', 'APP-1']);
    const [done] = (await b.runs()) as [RunRecord];
    // A run left going by a process that has exited since, as a crash leaves one.
    const gone = spawnSync(process.execPath, ['-e', '']).pid as number;
    const store = runStore(diskLocalStore(join(b.s.dir, '.clara')));
    const left: RunRecord = {
      ...done,
      id: '01JD0Z6Q8X4T2V9K3M5N7P1R2S',
      state: 'running',
      outcome: null,
      reason: null,
      ended: null,
      conductor_pid: gone,
      agent_pid: null,
    };
    await store.save(left);
    const stopped = await b.clara(['stop', left.id]);
    expect(stopped.code).toBe(0);
    expect(stopped.out).toMatch(/APP-1 crashed: Clara stopped while the run was going/);
    expect(await store.get(left.id)).toMatchObject({ state: 'finished', outcome: 'crashed' });
  });
});
