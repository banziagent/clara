/**
 * The static board answers from its snapshot what the server answers from the board (D12,
 * D-132). A filter, a ticket's timeline, the activity log and the board at a past moment are
 * worked out in the page, by the same library code, and must come out the same as the
 * operations'. Every other reading is the one the operation gave when the snapshot was taken,
 * and every reading the web app asks for is there.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  answerKey,
  INSIGHT_WINDOWS,
  SNAPSHOT_FORMAT,
  type Snapshot,
  takeSnapshot,
} from '../../../library/export/snapshot.js';
import { snapshotJson } from '../../../library/export/static.js';
import { activityList, activityUndo } from '../../../library/ops/activity.js';
import { execute } from '../../../library/ops/engine.js';
import { boardAt } from '../../../library/ops/insights.js';
import { knowledgePropose } from '../../../library/ops/knowledge.js';
import { type AnyOperation, findOperation } from '../../../library/ops/registry.js';
import { sprintCreate, sprintStart } from '../../../library/ops/sprints.js';
import {
  ticketArchive,
  ticketAssign,
  ticketList,
  ticketUpdate,
} from '../../../library/ops/tickets.js';
import {
  ticketApprove,
  ticketBlock,
  ticketClaim,
  ticketComplete,
} from '../../../library/ops/workflow.js';
import { readSnapshot, snapshotClient, unreadableClient } from '../../../web/client/snapshot.js';
import { CallError, type ClaraClient, type Connection } from '../../../web/client/types.js';
import { WINDOWS } from '../../../web/views/insights/facts.js';
import { AGENT, OTHER_AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

/** Someone reading a public board holds nothing on it, as the page's reader holds nothing. */
const READER = 'reader';

interface Week {
  board: TestBoard;
  snapshot: Snapshot;
  client: ClaraClient;
  ids: Record<'epic' | 'parse' | 'map' | 'retry' | 'docs' | 'old', string>;
}

/** A week on a small board: work done, work blocked, a sprint, an epic, an archive, an undo. */
async function week(): Promise<Week> {
  const board = testBoard();
  board.env.set('2026-11-09T09:00:00Z');
  const later = (hours: number) => board.env.advance(hours * 3_600_000);
  const epic = await board.create('Import bank statements', { type: 'epic' });
  const parse = await board.create('Parse OFX files', { epic, points: 3, labels: ['import'] });
  const map = await board.create('Map columns of a CSV export', {
    epic,
    points: 5,
    depends_on: [parse],
    labels: ['import', 'csv'],
  });
  const retry = await board.create('Retry a failed upload', { priority: 'p1' });
  const docs = await board.create('Write the import guide', { status: 'backlog' });
  const old = await board.create('Drop the old uploader');
  await board.run(sprintCreate, PERSON, {
    name: 'Imports',
    start: '2026-11-09',
    end: '2026-11-20',
  });
  await board.run(ticketUpdate, PERSON, { id: parse, sprint: 'S1' });
  await board.run(ticketUpdate, PERSON, { id: map, sprint: 'S1' });
  await board.run(sprintStart, PERSON, { id: 'S1' });
  later(3);
  await board.run(ticketClaim, AGENT, { id: parse });
  later(20);
  await board.run(ticketComplete, AGENT, { id: parse, summary: 'OFX 1 and 2 both parse.' });
  await board.run(ticketApprove, PERSON, { id: parse });
  later(24);
  await board.run(ticketClaim, OTHER_AGENT, { id: map });
  await board.run(ticketBlock, OTHER_AGENT, {
    id: map,
    reason: 'Column names differ by bank',
    question: 'Ask each bank for a sample, or guess from the headers?',
  });
  await board.run(ticketAssign, PERSON, { id: retry, assignee: PERSON });
  later(30);
  await board.run(ticketArchive, PERSON, { id: old });
  // Undone, so the log holds an event the board no longer shows.
  await board.run(ticketUpdate, PERSON, { id: retry, title: 'Retry uploads forever' });
  await board.run(activityUndo, PERSON, {});
  await board.run(knowledgePropose, AGENT, {
    kind: 'playbook',
    title: 'Adding a bank',
    body: 'Start from a real statement, never a made-up one.',
  });
  later(5);

  const ask = async (name: string, input: Record<string, unknown>) =>
    (await execute(findOperation(name) as AnyOperation, board.session, PERSON, input)).value;
  const snapshot = await takeSnapshot(ask, {
    at: board.env.clock.now().toISOString(),
    commit: 'a'.repeat(40),
    clara: '0.7.0',
    events: await board.events(),
  });
  return {
    board,
    snapshot,
    client: snapshotClient(snapshot),
    ids: { epic, parse, map, retry, docs, old },
  };
}

describe('the static board', () => {
  let w: Week;
  beforeAll(async () => {
    w = await week();
  });

  /** What the server answers, asked as someone who holds nothing on the board. */
  async function server(op: AnyOperation, input: Record<string, unknown>) {
    const { value, warnings } = await execute(op, w.board.session, READER, input);
    return { value, warnings };
  }

  async function page(name: string, input: Record<string, unknown>) {
    const { value, warnings } = await w.client.call(name, input);
    return { value, warnings };
  }

  it('asks the insights for the windows the page offers', () => {
    expect([...INSIGHT_WINDOWS]).toEqual([...WINDOWS]);
  });

  it('filters the board as the server does', async () => {
    const { epic } = w.ids;
    for (const query of [
      '',
      'is:open',
      'is:ready',
      'is:blocked',
      'is:mine',
      'is:stale',
      'status:todo',
      'label:import -label:csv',
      `epic:${epic}`,
      'sprint:active',
      'priority:p1',
      'assignee:sherwin',
      'bank',
      'sort:priority',
    ]) {
      for (const archived of [false, true]) {
        const input = { query, archived };
        expect(await page('ticket.list', input), `${query} ${archived}`).toEqual(
          await server(ticketList, input),
        );
      }
    }
  });

  it('refuses a filter it cannot read, as the server does', async () => {
    const refusal = await w.client.call('ticket.list', { query: 'status:' }).catch((e) => e);
    expect(refusal).toBeInstanceOf(CallError);
    const said = await execute(ticketList, w.board.session, READER, { query: 'status:' }).catch(
      (e) => e,
    );
    expect(refusal.code).toBe(said.code);
    expect(refusal.message).toBe(said.message);
  });

  it("gives the activity log and each ticket's timeline as the server does", async () => {
    const { parse, map, old } = w.ids;
    const inputs: Record<string, unknown>[] = [
      { limit: 100 },
      { limit: 3 },
      { limit: 1000 },
      { ticket: parse, limit: 200 },
      { ticket: map.toLowerCase(), limit: 200 },
      { ticket: old, limit: 200 },
      { actor: AGENT, limit: 100 },
      { actor: PERSON, ticket: map, limit: 2 },
    ];
    for (const input of inputs) {
      expect(await page('activity.list', input), JSON.stringify(input)).toEqual(
        await server(activityList, input),
      );
    }
  });

  it('replays the board at any moment as the server does', async () => {
    const first = w.snapshot.events[0]?.ts as string;
    const moments = [
      '2026-11-01',
      '2026-11-09',
      first,
      '2026-11-10T08:00:00Z',
      '2026-11-10T08:00:00+05:30',
      '2026-11-11',
      '2026-11-12T12:00:00Z',
      w.snapshot.at,
    ];
    for (const at of moments) {
      expect(await page('board.at', { at }), at).toEqual(await server(boardAt, { at }));
    }
    const refusal = await w.client.call('board.at', { at: 'last tuesday' }).catch((e) => e);
    expect(refusal).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('holds every other reading the page asks for, as the operation gave it', async () => {
    const answers = w.snapshot.answers;
    const has = (name: string, input: Record<string, unknown> = {}) =>
      expect(answers[answerKey(name, input)], answerKey(name, input)).toHaveProperty('value');
    for (const id of Object.values(w.ids)) has('ticket.get', { id });
    for (const days of WINDOWS) {
      has('insights.flow', { days });
      has('insights.forecast', { history_days: days });
      has('insights.scorecard', { since: `${days}d` });
    }
    has('sprint.burndown', { id: 'S1' });
    has('insights.forecast', { sprint: 'S1' });
    has('insights.forecast', { query: `epic:${w.ids.epic}` });
    has('knowledge.list');
    has('knowledge.get', { kind: 'playbook', name: 'adding-a-bank' });
    has('knowledge.pages');

    const detail = await w.client.call('ticket.get', { id: w.ids.map });
    expect(detail.value).toEqual(
      (await server(findOperation('ticket.get') as AnyOperation, { id: w.ids.map })).value,
    );
    // Answered as of the board the snapshot holds, and never a change.
    expect(detail.version).toBe((w.snapshot.board as { version: string }).version);
    expect(detail.changed).toBe(false);
  });

  it('keys an answer by what was asked, however the question was built', () => {
    expect(answerKey('insights.forecast', { sprint: 'S1', query: undefined })).toBe(
      answerKey('insights.forecast', { sprint: 'S1' }),
    );
    expect(answerKey('knowledge.get', { name: 'a', kind: 'playbook' })).toBe(
      answerKey('knowledge.get', { kind: 'playbook', name: 'a' }),
    );
    expect(answerKey('knowledge.list')).toBe('knowledge.list {}');
  });

  it('says plainly when it does not hold an answer', async () => {
    const missing = await w.client.call('ticket.get', { id: 'GEN-999' }).catch((e) => e);
    expect(missing).toBeInstanceOf(CallError);
    expect(missing).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    // Nothing here changes the board: a change is simply not something it holds.
    const change = await w.client.call('ticket.claim', { id: w.ids.retry }).catch((e) => e);
    expect(change).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('gives back a refusal the operation gave when the snapshot was taken', async () => {
    const snapshot: Snapshot = {
      ...w.snapshot,
      answers: {
        ...w.snapshot.answers,
        [answerKey('sprint.burndown', { id: 'S9' })]: {
          error: {
            code: 'NOT_FOUND',
            message: 'There is no sprint S9.',
            hint: 'See clara sprints.',
          },
        },
      },
    };
    const refusal = await snapshotClient(snapshot)
      .call('sprint.burndown', { id: 'S9' })
      .catch((e) => e);
    expect(refusal).toMatchObject({ code: 'NOT_FOUND', message: 'There is no sprint S9.' });
  });

  it('shows the board at once, as a snapshot, never live', () => {
    const seen: { boards: number; connection: Connection[] } = { boards: 0, connection: [] };
    w.client.follow({
      board: () => {
        seen.boards += 1;
      },
      patch: () => {
        throw new Error('A snapshot never changes.');
      },
      problem: () => {
        throw new Error('This snapshot is whole.');
      },
      connection: (state) => seen.connection.push(state),
    });
    expect(seen).toEqual({ boards: 1, connection: ['snapshot'] });
  });

  it('reads back exactly what the page was given', () => {
    const read = readSnapshot(snapshotJson(w.snapshot));
    expect(read).toEqual({ snapshot: JSON.parse(JSON.stringify(w.snapshot)) });
  });

  it('says why when the snapshot in a page cannot be read', () => {
    expect(readSnapshot('{"format":1,"at":')).toMatchObject({ problem: { code: 'PARSE_ERROR' } });
    expect(readSnapshot('null')).toMatchObject({ problem: { code: 'PARSE_ERROR' } });
    expect(readSnapshot(JSON.stringify({ format: SNAPSHOT_FORMAT + 1 }))).toMatchObject({
      problem: { code: 'UNSUPPORTED_VERSION' },
    });
    const problems: string[] = [];
    unreadableClient({ code: 'PARSE_ERROR', message: 'Cut short.', hint: 'Export again.' }).follow({
      board: () => {
        throw new Error('There is no board to show.');
      },
      patch: () => undefined,
      problem: (problem) => problems.push(problem.message),
      connection: () => undefined,
    });
    expect(problems).toEqual(['Cut short.']);
  });
});
