/**
 * The work loop end to end (D8, D-104): three fake agents behind the real Claude Code adapter,
 * each in a worktree of its own, working a board in waves as their dependencies end. The checks
 * approve the work (`review.mode: gates`), so each wave unblocks the next without a person.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentAdapter } from '../../library/conductor/adapter.js';
import { runStore } from '../../library/conductor/runs.js';
import { commandsToTrust, trustStore } from '../../library/conductor/trust.js';
import {
  planWork,
  type WorkNotice,
  type WorkOptions,
  type WorkResult,
  work,
} from '../../library/conductor/work.js';
import { fixedEnv, systemEnv } from '../../library/env.js';
import { isClaraError } from '../../library/errors.js';
import { serializeAgent } from '../../library/format/records.js';
import { defaultAgent } from '../../library/model/defaults.js';
import type { RunRecord } from '../../library/model/run.js';
import type { Ticket } from '../../library/model/types.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketAnswer } from '../../library/ops/workflow.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { claraMcpFromSource, type FakeAgentMode, fakeClaude } from '../helpers/agents.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const BY = 'ada-lovelace';
const NOW = new Date('2026-11-18T10:00:00Z');

/** The repository's check: work the fake agent marks "broken" fails it. */
const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

/** Three agents, one at a time each, routed by label; anything else goes to alpha. */
const ROUTING = [
  { when: 'label:web', agent: 'beta' },
  { when: 'label:docs', agent: 'gamma' },
  { agent: 'alpha' },
];

interface Board {
  s: CliSession;
  home: string;
  session: Session;
  notices: WorkNotice[];
  work(change?: Partial<WorkOptions>, modes?: Record<string, FakeAgentMode>): Promise<WorkResult>;
  ticket(id: string): Promise<Ticket>;
  runs(): Promise<RunRecord[]>;
}

async function board(config: Record<string, unknown> = {}): Promise<Board> {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  await s.ok(['init', '--yes', '--key', 'APP']);
  const settings: Record<string, unknown> = {
    checks: [{ name: 'test', run: `"${process.execPath}" check.mjs` }],
    'review.mode': 'gates',
    routing: ROUTING,
    // No origin here, so init chose merge; a test about merging asks for it.
    'conductor.on_approve': 'pr',
    ...config,
  };
  for (const [key, value] of Object.entries(settings)) {
    await s.ok(['config', key, JSON.stringify(value)]);
  }
  const dir = join(s.dir, '.clara');
  mkdirSync(join(dir, 'agents'), { recursive: true });
  for (const name of ['alpha', 'beta', 'gamma']) {
    writeFileSync(join(dir, 'agents', `${name}.md`), serializeAgent(defaultAgent(name, 'claude')));
  }

  const home = tempDir('clara-work-');
  const session: Session = {
    storage: diskStorage(dir),
    local: diskLocalStore(dir),
    env: systemEnv(),
  };
  const loaded = await loadBoard(session.storage);
  const commands = commandsToTrust(loaded.config, loaded.agents.values());
  trustStore(home).grant(s.dir, commands, new Date());
  const notices: WorkNotice[] = [];

  return {
    s,
    home,
    session,
    notices,
    work(change = {}, modes = {}) {
      return work({
        root: s.dir,
        home,
        session,
        env: { ...process.env, FAKE_AGENT_MODES: JSON.stringify(modes) },
        adapters: [fakeClaude()],
        mcp: (env) => claraMcpFromSource(env),
        by: BY,
        graceMs: 500,
        onNotice: (notice) => notices.push(notice),
        ...change,
      });
    },
    async ticket(id) {
      return (await loadBoard(session.storage)).tickets.get(id) as Ticket;
    },
    async runs() {
      return (await runStore(session.local as NonNullable<Session['local']>).list()).runs;
    },
  };
}

/** The wave plan's board: three tickets at once, then the one two of them unblock, then its own. */
async function waves(b: Board): Promise<void> {
  await b.s.ok(['add', 'Store the sign-in tokens']);
  await b.s.ok(['add', 'Show the sign-in form', '-l', 'web']);
  await b.s.ok(['add', 'Write the sign-in guide', '-l', 'docs']);
  await b.s.ok(['add', 'Sign in with the stored token', '--depends-on', 'APP-1,APP-2']);
  await b.s.ok(['add', 'Document signing in with a token', '-l', 'docs', '--depends-on', 'APP-4']);
}

/** The order runs started and ended in, and the most that went at once. */
function timeline(notices: readonly WorkNotice[]) {
  const order: string[] = [];
  let going = 0;
  let most = 0;
  for (const notice of notices) {
    if (notice.type !== 'run') continue;
    if (notice.notice.type === 'run') {
      order.push(`start ${notice.ticket}`);
      going += 1;
      most = Math.max(most, going);
    } else if (notice.notice.type === 'finished') {
      order.push(`end ${notice.ticket}`);
      going -= 1;
    }
  }
  return { order, most };
}

/** The fake Claude Code, counting how often its program is probed. */
function counted(): { adapter: AgentAdapter; count(): number } {
  const claude = fakeClaude();
  let probes = 0;
  return {
    adapter: {
      ...claude,
      detect(...args: Parameters<AgentAdapter['detect']>) {
        probes += 1;
        return claude.detect(...args);
      },
    },
    count: () => probes,
  };
}

/** Waits until a notice matches. */
async function until(b: Board, match: (notice: WorkNotice) => boolean): Promise<void> {
  while (!b.notices.some(match)) await new Promise((resolve) => setTimeout(resolve, 25));
}

describe('work', { timeout: 180_000 }, () => {
  it('works three tickets at once, then what each wave unblocks, until none is left', async () => {
    const b = await board();
    await waves(b);
    const probed = counted();
    const result = await b.work({ adapters: [probed.adapter] });
    // Five runs on one program, which the loop asked once whether it is there and signed in.
    expect(probed.count()).toBe(1);
    expect(result.runs.map((run) => run.outcome)).toEqual(Array(5).fill('review'));
    expect(result).toMatchObject({ skipped: [], paused: false, stopped: false });
    for (const id of ['APP-1', 'APP-2', 'APP-3', 'APP-4', 'APP-5']) {
      expect((await b.ticket(id)).status).toBe('done');
    }
    const agents = Object.fromEntries(result.runs.map((run) => [run.ticket, run.agent]));
    expect(agents).toEqual({
      'APP-1': 'alpha',
      'APP-2': 'beta',
      'APP-3': 'gamma',
      'APP-4': 'alpha',
      'APP-5': 'gamma',
    });

    const { order, most } = timeline(b.notices);
    expect(most).toBe(3);
    expect(order.slice(0, 3).sort()).toEqual(['start APP-1', 'start APP-2', 'start APP-3']);
    const at = (entry: string) => order.indexOf(entry);
    expect(at('start APP-4')).toBeGreaterThan(Math.max(at('end APP-1'), at('end APP-2')));
    expect(at('start APP-5')).toBeGreaterThan(at('end APP-4'));

    // Each ticket's turn ends once, after its run has finished, so a caller can act on it.
    const ended = b.notices.flatMap((notice) => (notice.type === 'ended' ? [notice.ticket] : []));
    expect([...ended].sort()).toEqual(['APP-1', 'APP-2', 'APP-3', 'APP-4', 'APP-5']);
    for (const id of ended) {
      const finished = b.notices.findIndex(
        (notice) =>
          notice.type === 'run' && notice.ticket === id && notice.notice.type === 'finished',
      );
      expect(
        b.notices.findIndex((notice) => notice.type === 'ended' && notice.ticket === id),
      ).toBeGreaterThan(finished);
    }
  });

  it('plans the same work as waves, without starting anything', async () => {
    const b = await board();
    await waves(b);
    await b.s.ok(['add', 'Pick the token store', '-a', 'grace-hopper']);
    await b.s.ok(['add', 'Rotate the stored tokens', '--depends-on', 'APP-6']);

    const plan = await planWork(await loadBoard(b.session.storage), [], {
      now: NOW,
      adapters: ['claude'],
    });
    const named = plan.waves.map((wave) =>
      wave.map(({ ticket, choice }) => `${ticket.id} ${choice?.agent}`),
    );
    expect(named).toEqual([
      ['APP-1 alpha', 'APP-2 beta', 'APP-3 gamma'],
      ['APP-4 alpha'],
      ['APP-5 gamma'],
    ]);
    expect(plan.waiting.map(({ ticket, on }) => [ticket.id, on])).toEqual([['APP-7', ['APP-6']]]);
    expect(plan).toMatchObject({ unrouted: [], reviewMode: 'gates', maxParallel: 3 });
    expect(await b.runs()).toEqual([]);
  });

  it('keeps to conductor.max_parallel across agents', async () => {
    const b = await board({ 'conductor.max_parallel': 2 });
    await waves(b);
    const result = await b.work();
    expect(result.runs).toHaveLength(5);
    expect(timeline(b.notices).most).toBe(2);
  });

  it('with once, works only what could start at first, at most --max at a time', async () => {
    const b = await board();
    await waves(b);
    const result = await b.work({ once: true, maxParallel: 1 });
    expect(result.runs.map((run) => run.ticket)).toEqual(['APP-1', 'APP-2', 'APP-3']);
    expect(timeline(b.notices).most).toBe(1);
    // APP-4 became ready as the others ended, and waits for the next loop.
    expect((await b.ticket('APP-4')).status).toBe('todo');
  });

  it('starts nothing for an agent that is not signed in, having asked once', async () => {
    const b = await board();
    await waves(b);
    const probed = counted();
    const result = await b.work({
      adapters: [probed.adapter],
      env: { ...process.env, FAKE_AGENT_SIGNED_OUT: '1' },
    });
    expect(probed.count()).toBe(1);
    expect(result.runs).toEqual([]);
    expect(await b.runs()).toEqual([]);
    expect(result.skipped.length).toBeGreaterThan(0);
    for (const skipped of result.skipped) {
      expect(skipped).toMatchObject({
        code: 'AGENT_UNAVAILABLE',
        message: expect.stringContaining('Claude Code is not signed in here.'),
      });
    }
    for (const id of ['APP-1', 'APP-2', 'APP-3']) {
      expect((await b.ticket(id)).status).toBe('todo');
    }
  });

  it('skips a ticket no agent takes, says why once, and works the rest', async () => {
    const b = await board({ routing: [{ when: 'label:web', agent: 'beta' }] });
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['add', 'Show the sign-in form', '-l', 'web']);
    const result = await b.work();

    expect(result.runs.map((run) => [run.ticket, run.outcome])).toEqual([['APP-2', 'review']]);
    expect(result.skipped).toEqual([
      { ticket: 'APP-1', code: 'NO_ROUTE', message: expect.any(String) },
    ]);
    expect(b.notices.filter((notice) => notice.type === 'skipped')).toHaveLength(1);
    expect((await b.ticket('APP-1')).status).toBe('todo');

    const plan = await planWork(await loadBoard(b.session.storage), await b.runs(), {
      now: NOW,
      adapters: ['claude'],
    });
    expect(plan.waves).toEqual([]);
    expect(plan.unrouted.map(({ ticket }) => ticket.id)).toEqual(['APP-1']);
  });

  it("works only its own runtime's tickets, and leaves the rest to the other, said once", async () => {
    const b = await board();
    writeFileSync(
      join(b.s.dir, '.clara', 'agents', 'beta.md'),
      serializeAgent({ ...defaultAgent('beta', 'claude'), runtime: 'actions' }),
    );
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['add', 'Show the sign-in form', '-l', 'web']);
    const plan = async (runtime?: 'actions') =>
      planWork(await loadBoard(b.session.storage), await b.runs(), {
        now: NOW,
        adapters: ['claude'],
        ...(runtime !== undefined && { runtime }),
      });
    const ids = (tickets: readonly { ticket: Ticket }[]) => tickets.map(({ ticket }) => ticket.id);
    const local = await plan();
    expect(local.waves.map(ids)).toEqual([['APP-1']]);
    expect(local.unrouted.map(({ ticket, reason }) => [ticket.id, reason])).toEqual([
      [
        'APP-2',
        'APP-2 is for agent:beta, which runs in GitHub Actions, in the clara-work workflow.',
      ],
    ]);
    const actions = await plan('actions');
    expect(actions.waves.map(ids)).toEqual([['APP-2']]);
    expect(ids(actions.unrouted)).toEqual(['APP-1']);

    const here = await b.work();
    expect(here.runs.map((run) => [run.ticket, run.outcome])).toEqual([['APP-1', 'review']]);
    expect(here.skipped).toEqual([
      { ticket: 'APP-2', code: 'OTHER_RUNTIME', message: expect.stringContaining('agent:beta') },
    ]);
    expect((await b.ticket('APP-2')).status).toBe('todo');

    b.notices.length = 0;
    const there = await b.work({ runtime: 'actions' });
    expect(there.runs.map((run) => [run.ticket, run.outcome])).toEqual([['APP-2', 'review']]);
    expect(there.skipped).toEqual([]);
  });

  it('carries on a ticket once its question is answered', async () => {
    const b = await board();
    await b.s.ok(['add', 'Store the sign-in tokens']);
    const first = await b.work({}, { 'APP-1': 'block' });
    expect(first.runs.map((run) => run.outcome)).toEqual(['blocked']);
    expect((await b.ticket('APP-1')).status).toBe('blocked');

    await execute(ticketAnswer, b.session, BY, { id: 'APP-1', answer: 'Keep them for a day.' });
    const plan = await planWork(await loadBoard(b.session.storage), await b.runs(), {
      now: NOW,
      adapters: ['claude'],
    });
    expect(plan.waves[0]?.map(({ ticket, carriesOn }) => [ticket.id, carriesOn])).toEqual([
      ['APP-1', true],
    ]);
    const second = await b.work({}, { 'APP-1': 'block' });
    expect(second.runs.map((run) => run.outcome)).toEqual(['review']);
    expect((await b.ticket('APP-1')).status).toBe('done');
  });

  it('under on_approve merge, starts a ticket once the work it depends on is merged', async () => {
    const b = await board({ 'conductor.on_approve': 'merge' });
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['add', 'Sign in with the stored token', '--depends-on', 'APP-1']);
    // APP-1 is done and its branch is not merged: as between an approval and its merge, or
    // after a merge was refused.
    b.s.git('checkout', '-q', '-b', 'tokens');
    writeFileSync(join(b.s.dir, 'tokens.txt'), 'stored\n');
    b.s.git('add', 'tokens.txt');
    b.s.git('commit', '-q', '-m', 'Store the tokens');
    b.s.git('checkout', '-q', 'main');
    await b.s.ok(['edit', 'APP-1', '--branch', 'tokens']);
    await b.s.ok(['move', 'APP-1', 'done']);

    const first = await b.work();
    expect(first.runs).toEqual([]);
    expect(b.notices).toContainEqual({
      type: 'waiting',
      ticket: 'APP-2',
      on: ['APP-1'],
      base: 'main',
    });
    expect((await b.ticket('APP-2')).status).toBe('todo');

    b.s.git('merge', '-q', '--no-edit', 'tokens');
    const second = await b.work();
    expect(second.runs.map((run) => [run.ticket, run.outcome])).toEqual([['APP-2', 'review']]);
    expect(b.notices.filter((notice) => notice.type === 'waiting')).toHaveLength(1);
  });

  it('under on_approve pr, does not wait for a pull request to merge', async () => {
    const b = await board({ 'conductor.on_approve': 'pr' });
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['add', 'Sign in with the stored token', '--depends-on', 'APP-1']);
    b.s.git('checkout', '-q', '-b', 'tokens');
    writeFileSync(join(b.s.dir, 'tokens.txt'), 'stored\n');
    b.s.git('add', 'tokens.txt');
    b.s.git('commit', '-q', '-m', 'Store the tokens');
    b.s.git('checkout', '-q', 'main');
    await b.s.ok(['edit', 'APP-1', '--branch', 'tokens']);
    await b.s.ok(['move', 'APP-1', 'done']);

    const result = await b.work();
    expect(result.runs.map((run) => run.ticket)).toEqual(['APP-2']);
    expect(b.notices.some((notice) => notice.type === 'waiting')).toBe(false);
  });

  it('starts nothing once the daily ceiling is spent, and says so', async () => {
    const b = await board({ 'conductor.daily_budget_usd': 0 });
    await b.s.ok(['add', 'Store the sign-in tokens']);
    const result = await b.work();
    expect(result).toMatchObject({ runs: [], paused: true, stopped: false });
    const paused = b.notices.filter((notice) => notice.type === 'paused');
    expect(paused).toHaveLength(1);
    expect(paused[0]).toMatchObject({ day: { ceiling: 0, left: 0 } });
    expect((await b.ticket('APP-1')).status).toBe('todo');
  });

  it('stops every run when stopped', async () => {
    const b = await board();
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['add', 'Show the sign-in form', '-l', 'web']);
    const controller = new AbortController();
    const going = b.work({ signal: controller.signal }, { 'APP-1': 'hang', 'APP-2': 'hang' });
    await until(
      b,
      (notice) =>
        notice.type === 'run' && notice.ticket === 'APP-2' && notice.notice.type === 'agent',
    );
    await until(
      b,
      (notice) =>
        notice.type === 'run' && notice.ticket === 'APP-1' && notice.notice.type === 'agent',
    );
    controller.abort();
    const result = await going;
    expect(result.stopped).toBe(true);
    expect(result.runs.map((run) => run.outcome)).toEqual(['stopped', 'stopped']);
    expect((await b.runs()).every((run) => run.state === 'finished')).toBe(true);
  });

  it('with watch, carries on a ticket answered within the second its run ended', async () => {
    const b = await board();
    await b.s.ok(['add', 'Store the sign-in tokens']);
    const controller = new AbortController();
    const going = b.work(
      { signal: controller.signal, watch: true, pollMs: 100 },
      { 'APP-1': 'block' },
    );
    await until(b, (notice) => notice.type === 'ended');
    const blocked = await b.ticket('APP-1');
    expect(blocked.status).toBe('blocked');
    // Times on the board have whole seconds, so an answer in the same second leaves the
    // ticket's `updated` as it was. It is a change all the same.
    const sameSecond = { ...b.session, env: fixedEnv({ start: blocked.updated, stepMs: 0 }) };
    await execute(ticketAnswer, sameSecond, BY, { id: 'APP-1', answer: 'Keep them for a day.' });
    expect((await b.ticket('APP-1')).updated).toBe(blocked.updated);
    await until(b, () => b.notices.filter((notice) => notice.type === 'ended').length === 2);
    controller.abort();
    const result = await going;
    expect(result.runs.map((run) => [run.ticket, run.outcome])).toEqual([
      ['APP-1', 'blocked'],
      ['APP-1', 'review'],
    ]);
    expect((await b.ticket('APP-1')).status).toBe('done');
  });

  it('with watch, starts a ticket added while it waits', async () => {
    const b = await board();
    const controller = new AbortController();
    const going = b.work({ signal: controller.signal, watch: true, pollMs: 100 });
    await until(b, (notice) => notice.type === 'idle');
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await until(b, (notice) => notice.type === 'run' && notice.notice.type === 'finished');
    controller.abort();
    const result = await going;
    expect(result.runs.map((run) => [run.ticket, run.outcome])).toEqual([['APP-1', 'review']]);
    expect(result.stopped).toBe(true);
  });

  it('refuses with NOT_TRUSTED when the commands changed since they were trusted', async () => {
    const b = await board();
    await b.s.ok(['add', 'Store the sign-in tokens']);
    await b.s.ok(['config', 'checks', JSON.stringify([{ name: 'test', run: 'node other.mjs' }])]);
    let refusal: unknown;
    try {
      await b.work();
    } catch (error) {
      refusal = error;
    }
    expect(isClaraError(refusal) && refusal.code).toBe('NOT_TRUSTED');
    expect(await b.runs()).toEqual([]);
  });
});
