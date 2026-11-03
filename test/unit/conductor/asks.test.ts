/**
 * The questions a run puts to people (D-107): kept on the machine running it, answered once by
 * whoever comes first, and watched by the conductor so its terminal shows them.
 */
import { describe, expect, it, vi } from 'vitest';
import { askStore } from '../../../library/conductor/asks.js';
import { AGENT_GONE, type AskChange, watchAsks } from '../../../library/conductor/bridge.js';
import {
  ASK_INPUT_CHARS,
  type Ask,
  type AskAnswer,
  askInput,
  askKey,
  askSummary,
  parseAsk,
} from '../../../library/model/ask.js';
import { memoryLocalStore } from '../../../library/storage/memory.js';

const RUN = '01J9ZK3V0QF3M7S9W2X4Y6Z8A0';
const OTHER = '01J9ZK3V0QF3M7S9W2X4Y6Z8B0';

function question(id: string, change: Partial<Ask> = {}): Ask {
  return {
    v: 1,
    id,
    run: RUN,
    ticket: 'APP-3',
    agent: 'agent:claude',
    tool: 'Bash',
    input: JSON.stringify({ command: 'curl -s https://example.com/schema.json' }),
    asked: '2026-11-18T09:00:00Z',
    answer: null,
    ...change,
  };
}

const ids = [
  '01J9ZK40000000000000000001',
  '01J9ZK40000000000000000002',
  '01J9ZK40000000000000000003',
];
const yes: AskAnswer = { allow: true, by: 'sam', at: '2026-11-18T09:01:00Z', note: null };
const no: AskAnswer = { allow: false, by: 'bharat', at: '2026-11-18T09:01:00Z', note: 'Not now.' };
const gone: AskAnswer = { allow: false, by: 'system', at: '2026-11-18T09:02:00Z', note: 'Ended.' };

describe('the ask store', () => {
  it('keeps a run’s questions in order, apart from other runs, and leaves out what it cannot read', async () => {
    const local = memoryLocalStore();
    const asks = askStore(local);
    await asks.add(question(ids[1] as string));
    await asks.add(question(ids[0] as string));
    await asks.add(question(ids[2] as string, { run: OTHER }));
    await local.set(`asks/${RUN}/notes.txt`, 'not a question');
    await local.set(askKey(RUN, '01J9ZK4000000000000000000Z'), '{"v":1');
    // A question filed under the wrong run is not that run's.
    await local.set(
      askKey(RUN, ids[2] as string),
      JSON.stringify(question(ids[2] as string, { run: OTHER })),
    );
    expect((await asks.list(RUN)).map((ask) => ask.id)).toEqual([ids[0], ids[1]]);
    expect((await asks.list(OTHER)).map((ask) => ask.id)).toEqual([ids[2]]);
    expect(await asks.get(RUN, ids[0] as string)).toEqual(question(ids[0] as string));
    expect(await asks.get(RUN, '01J9ZK40000000000000000009')).toBeUndefined();
  });

  it('refuses a question that exists, or one that is not valid', async () => {
    const asks = askStore(memoryLocalStore());
    await asks.add(question(ids[0] as string));
    await expect(asks.add(question(ids[0] as string))).rejects.toThrow(/exists already/);
    await expect(asks.add(question(ids[1] as string, { tool: '' }))).rejects.toThrow();
  });

  it('takes the first answer and only the first', async () => {
    const asks = askStore(memoryLocalStore());
    await asks.add(question(ids[0] as string));
    expect(await asks.answer(RUN, ids[0] as string, yes)).toEqual({
      ask: { ...question(ids[0] as string), answer: yes },
      taken: true,
    });
    expect(await asks.answer(RUN, ids[0] as string, no)).toEqual({
      ask: { ...question(ids[0] as string), answer: yes },
      taken: false,
    });
    expect(await asks.answer(RUN, ids[1] as string, no)).toBeUndefined();
    expect(await asks.waiting(RUN)).toEqual([]);
  });

  it('answers once when two answer in the same moment', async () => {
    const asks = askStore(memoryLocalStore());
    await asks.add(question(ids[0] as string));
    const results = await Promise.all([
      asks.answer(RUN, ids[0] as string, yes),
      asks.answer(RUN, ids[0] as string, no),
      asks.answer(RUN, ids[0] as string, gone),
    ]);
    expect(results.filter((result) => result?.taken === true)).toHaveLength(1);
    const final = (await asks.get(RUN, ids[0] as string))?.answer;
    // Each sees the one answer that was taken.
    expect(results.map((result) => result?.ask.answer)).toEqual([final, final, final]);
  });

  it('closes what is still waiting when the run ends, and nothing already answered', async () => {
    const asks = askStore(memoryLocalStore());
    for (const id of ids) await asks.add(question(id));
    await asks.answer(RUN, ids[1] as string, no);
    const closed = await asks.close(RUN, gone);
    expect(closed.map((ask) => ask.id)).toEqual([ids[0], ids[2]]);
    expect(closed.map((ask) => ask.answer)).toEqual([gone, gone]);
    expect((await asks.get(RUN, ids[1] as string))?.answer).toEqual(no);
    expect(await asks.close(RUN, gone)).toEqual([]);
  });
});

describe('a question as stored and shown', () => {
  it('reads only a valid question', () => {
    expect(parseAsk(JSON.stringify(question(ids[0] as string)))).toEqual(
      question(ids[0] as string),
    );
    expect(parseAsk('{')).toBeUndefined();
    expect(parseAsk(JSON.stringify({ ...question(ids[0] as string), extra: 1 }))).toBeUndefined();
  });

  it('masks what the agent wants to do before cutting it, so no half secret is kept', () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const mask = (text: string) => text.replaceAll(token, '[hidden]');
    expect(askInput({ command: `curl -H "Authorization: ${token}"` }, mask)).toBe(
      JSON.stringify({ command: 'curl -H "Authorization: [hidden]"' }),
    );
    const long = askInput({ command: `${'x'.repeat(ASK_INPUT_CHARS - 20)} ${token}` }, mask);
    expect(long).toHaveLength(ASK_INPUT_CHARS + 1);
    expect(long.endsWith('…')).toBe(true);
    expect(long).not.toContain('ghp_');
    expect(askInput(undefined, mask)).toBe('{}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(askInput(circular, mask)).toBe('{}');
  });

  it('says in one line what the agent wants, by the field that tells most', () => {
    expect(askSummary(question(ids[0] as string))).toBe(
      'Bash: curl -s https://example.com/schema.json',
    );
    expect(
      askSummary({ tool: 'WebFetch', input: '{"url":"https://example.com","prompt":"read it"}' }),
    ).toBe('WebFetch: https://example.com');
    expect(askSummary({ tool: 'Bash', input: '{"command":"npm\\n  install\\tleft-pad"}' })).toBe(
      'Bash: npm install left-pad',
    );
    // With no telling field, or input cut short, it shows the input itself.
    expect(askSummary({ tool: 'mcp__github__create_issue', input: '{"title":"x"}' })).toBe(
      'mcp__github__create_issue: {"title":"x"}',
    );
    expect(askSummary({ tool: 'Bash', input: '{"command":"ec…' })).toBe('Bash: {"command":"ec…');
    const said = askSummary({ tool: 'Bash', input: JSON.stringify({ command: 'y'.repeat(400) }) });
    expect(said).toBe(`Bash: ${'y'.repeat(300)}…`);
  });
});

describe('watching a run’s questions', () => {
  it('reports each question and each answer once, and closes what is left when the agent stops', async () => {
    const asks = askStore(memoryLocalStore());
    const changes: AskChange[] = [];
    const watch = watchAsks(asks, RUN, (change) => changes.push(change), 5);
    await asks.add(question(ids[0] as string));
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await asks.add(question(ids[1] as string));
    await asks.answer(RUN, ids[0] as string, yes);
    await vi.waitFor(() => expect(changes).toHaveLength(3));
    await watch.stop('2026-11-18T09:05:00Z');
    expect(
      changes.map((change) => [change.type, change.ask.id, change.ask.answer?.by ?? null]),
    ).toEqual([
      ['ask', ids[0], null],
      // Within one look, a question is reported before its answer.
      ...(changes[1]?.type === 'ask'
        ? [
            ['ask', ids[1], null],
            ['answered', ids[0], 'sam'],
          ]
        : [
            ['answered', ids[0], 'sam'],
            ['ask', ids[1], null],
          ]),
      ['answered', ids[1], 'system'],
    ]);
    expect(changes.at(-1)?.ask.answer).toEqual({
      allow: false,
      by: 'system',
      at: '2026-11-18T09:05:00Z',
      note: AGENT_GONE,
    });
    expect(await asks.waiting(RUN)).toEqual([]);
  });

  it('reports a question asked and answered between two looks as both', async () => {
    const asks = askStore(memoryLocalStore());
    const changes: AskChange[] = [];
    const watch = watchAsks(asks, RUN, (change) => changes.push(change), 60_000);
    await asks.add(question(ids[0] as string));
    await asks.answer(RUN, ids[0] as string, no);
    await watch.stop('2026-11-18T09:05:00Z');
    expect(changes.map((change) => change.type)).toEqual(['ask', 'answered']);
    expect(changes[0]?.ask.answer).toBeNull();
    expect(changes[1]?.ask.answer).toEqual(no);
  });

  it('stops quietly when what is left cannot be closed', async () => {
    const asks = askStore(memoryLocalStore());
    const broken = {
      ...asks,
      async close(): Promise<Ask[]> {
        throw new Error('EIO');
      },
    };
    const changes: AskChange[] = [];
    const watch = watchAsks(broken, RUN, (change) => changes.push(change), 60_000);
    await asks.add(question(ids[0] as string));
    await expect(watch.stop('2026-11-18T09:05:00Z')).resolves.toBeUndefined();
    expect(changes.map((change) => change.type)).toEqual(['ask']);
    expect((await asks.waiting(RUN)).map((ask) => ask.id)).toEqual([ids[0]]);
  });

  it('keeps watching when a look fails', async () => {
    const asks = askStore(memoryLocalStore());
    let failing = true;
    const flaky = {
      ...asks,
      async list(run: string) {
        if (failing) {
          failing = false;
          throw new Error('EIO');
        }
        return asks.list(run);
      },
    };
    const changes: AskChange[] = [];
    const watch = watchAsks(flaky, RUN, (change) => changes.push(change), 5);
    await asks.add(question(ids[0] as string));
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await watch.stop('2026-11-18T09:05:00Z');
    expect(changes.map((change) => change.type)).toEqual(['ask', 'answered']);
  });
});
