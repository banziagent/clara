/**
 * Properties of the board under any sequence of operations (E1). Random runs of claims,
 * hand-offs, reviews, moves, undo, archive and sprints by people and agents, and after each
 * run the log must show that:
 *
 * - no ticket ever had two holders: a claim only ever took a ticket nobody else held;
 * - no ticket id was ever given out twice, even after an undo;
 * - nothing an agent did produced `done` without an approval the review mode allows;
 * - replaying the log gives the status, assignee, sprint and points in the files;
 * - `clara doctor` finds nothing: Clara's own operations never leave what it repairs.
 *
 * Refusals are expected along the way; the properties are about what got through.
 */
import { describe, expect, it } from 'vitest';
import { isClaraError } from '../../library/errors.js';
import {
  GITATTRIBUTES_PATH,
  GITATTRIBUTES_TEXT,
  GITIGNORE_PATH,
  GITIGNORE_TEXT,
} from '../../library/format/paths.js';
import { effectiveEvents } from '../../library/log/log.js';
import { replay } from '../../library/log/replay.js';
import { isAgentActor } from '../../library/model/ids.js';
import type { Event, ReviewMode } from '../../library/model/types.js';
import { activityUndo } from '../../library/ops/activity.js';
import type { Operation } from '../../library/ops/define.js';
import { doctorCheck } from '../../library/ops/doctor.js';
import { sprintClose, sprintCreate, sprintStart } from '../../library/ops/sprints.js';
import {
  ticketArchive,
  ticketAssign,
  ticketCreate,
  ticketRestore,
  ticketUpdate,
} from '../../library/ops/tickets.js';
import {
  ticketAnswer,
  ticketApprove,
  ticketBlock,
  ticketCheckpoint,
  ticketClaim,
  ticketComment,
  ticketComplete,
  ticketMove,
  ticketReject,
  ticketRelease,
  ticketRequestChanges,
  verifyRecord,
} from '../../library/ops/workflow.js';
import {
  AGENT,
  OTHER_AGENT,
  OTHER_PERSON,
  PERSON,
  type TestBoard,
  testBoard,
} from '../helpers/board.js';
import { fc } from '../helpers/property.js';

const REVIEWER = 'agent:gemini';
const AGENTS = [AGENT, OTHER_AGENT, REVIEWER] as const;
const PEOPLE = [PERSON, OTHER_PERSON] as const;
const COMMITS = [
  '3f9c2a17be04d1c58e6a0f2b9d4e7c1a5b8f6e20',
  'a41d0c9e7b25f3168d4c0e9a7b3f2d1c6e5a8b90',
];
const STATUSES = ['backlog', 'todo', 'in_progress', 'blocked', 'in_review', 'done'] as const;

/** Each run is a few dozen operations; a quarter of the global run count keeps CI quick. */
const RUNS = Math.max(25, Math.round((fc.readConfigureGlobal().numRuns ?? 200) / 2));

interface Step {
  operation: Operation<never, unknown>;
  actor: string;
  input: Record<string, unknown>;
  [fc.toStringMethod]: () => string;
}

/** A step prints as `agent:claude ticket.claim {"id":"GEN-2"}` in a counterexample. */
function step<I, O>(
  operation: Operation<I, O>,
  actor: string,
  input: Record<string, unknown>,
): Step {
  return {
    operation: operation as Operation<never, unknown>,
    actor,
    input,
    [fc.toStringMethod]: () => `${actor} ${operation.name} ${JSON.stringify(input)}`,
  };
}

/** Mostly the three tickets that exist from the start; sometimes the epic or a new one. */
const id = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom('GEN-2', 'GEN-3', 'GEN-4') },
  { weight: 1, arbitrary: fc.constantFrom('GEN-1', 'GEN-5', 'GEN-6') },
);
const agent = fc.constantFrom(...AGENTS);
const person = fc.constantFrom(...PEOPLE);
const commit = fc.constantFrom(...COMMITS);

function agentStep(): fc.Arbitrary<Step> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.tuple(agent, id).map(([a, i]) => step(ticketClaim, a, { id: i })) },
    fc.tuple(agent, id).map(([a, i]) => step(ticketRelease, a, { id: i, note: 'Stuck on CI.' })),
    fc
      .tuple(agent, id)
      .map(([a, i]) =>
        step(ticketBlock, a, { id: i, reason: 'The API is undecided.', question: 'REST or RPC?' }),
      ),
    fc.tuple(agent, id).map(([a, i]) => step(ticketComment, a, { id: i, text: 'Halfway there.' })),
    fc
      .tuple(agent, id, fc.subarray([1, 2]))
      .map(([a, i, done]) =>
        step(ticketCheckpoint, a, { id: i, done, handoff: 'Sessions work; tests next.' }),
      ),
    {
      weight: 3,
      arbitrary: fc.tuple(agent, id, fc.option(commit, { nil: undefined })).map(([a, i, c]) =>
        step(ticketComplete, a, {
          id: i,
          summary: 'Added the sign-in form.',
          ...(c === undefined ? {} : { commit: c }),
        }),
      ),
    },
    {
      weight: 2,
      arbitrary: fc.tuple(agent, id, commit, fc.boolean()).map(([a, i, c, passed]) =>
        step(verifyRecord, a, {
          id: i,
          commit: c,
          results: [{ name: 'test', passed, exit_code: passed ? 0 : 1, duration_ms: 1200 }],
        }),
      ),
    },
    {
      weight: 3,
      arbitrary: fc.tuple(agent, id).map(([a, i]) => step(ticketApprove, a, { id: i })),
    },
    fc
      .tuple(agent, id)
      .map(([a, i]) => step(ticketRequestChanges, a, { id: i, note: 'Add a test for expiry.' })),
    fc.tuple(agent, id).map(([a, i]) => step(ticketReject, a, { id: i, note: 'Not needed.' })),
    {
      weight: 3,
      arbitrary: fc
        .tuple(agent, id, fc.constantFrom(...STATUSES))
        .map(([a, i, to]) => step(ticketMove, a, { id: i, to })),
    },
    agent.map((a) => step(ticketCreate, a, { title: 'Follow-up' })),
    fc
      .tuple(agent, id, fc.constantFrom(1, 2, 3, 5, 8))
      .map(([a, i, points]) => step(ticketUpdate, a, { id: i, points })),
  );
}

/** An agent picking a ticket up and handing it in, which single steps rarely line up. */
function agentWork(): fc.Arbitrary<Step[]> {
  return fc
    .tuple(
      agent,
      id,
      fc.option(commit, { nil: undefined }),
      fc.option(fc.boolean(), { nil: undefined }),
    )
    .map(([a, i, c, passed]) => [
      step(ticketClaim, a, { id: i }),
      // The checks ran on the commit before it was handed in, as `clara verify` does.
      ...(c === undefined || passed === undefined
        ? []
        : [
            step(verifyRecord, a, {
              id: i,
              commit: c,
              results: [{ name: 'test', passed, exit_code: passed ? 0 : 1, duration_ms: 900 }],
            }),
          ]),
      step(ticketComplete, a, {
        id: i,
        summary: 'Added the sign-in form.',
        ...(c === undefined ? {} : { commit: c }),
      }),
    ]);
}

/** A run of agent steps, about a third of them whole pieces of work. */
function agentRun(): fc.Arbitrary<Step[]> {
  return fc
    .array(
      fc.oneof(
        { weight: 2, arbitrary: agentStep().map((single) => [single]) },
        { weight: 1, arbitrary: agentWork() },
      ),
      { minLength: 5, maxLength: 40 },
    )
    .map((groups) => groups.flat());
}

function personStep(): fc.Arbitrary<Step> {
  return fc.oneof(
    {
      weight: 3,
      arbitrary: fc
        .tuple(person, id, fc.constantFrom(...STATUSES))
        .map(([p, i, to]) => step(ticketMove, p, { id: i, to })),
    },
    fc
      .tuple(person, id, fc.constantFrom(null, PERSON, AGENT, OTHER_AGENT))
      .map(([p, i, assignee]) => step(ticketAssign, p, { id: i, assignee })),
    fc
      .tuple(person, id, fc.constantFrom(null, 'S1', 'S2'), fc.constantFrom(null, 2, 3))
      .map(([p, i, sprint, points]) => step(ticketUpdate, p, { id: i, sprint, points })),
    fc.tuple(person, id).map(([p, i]) => step(ticketArchive, p, { id: i })),
    fc.tuple(person, id).map(([p, i]) => step(ticketRestore, p, { id: i })),
    { weight: 2, arbitrary: person.map((p) => step(activityUndo, p, {})) },
    fc.tuple(person, id).map(([p, i]) => step(ticketApprove, p, { id: i })),
    fc.tuple(person, id).map(([p, i]) => step(ticketAnswer, p, { id: i, answer: 'REST.' })),
    fc.tuple(person, fc.constantFrom('task', 'epic') as fc.Arbitrary<string>).map(([p, type]) =>
      step(ticketCreate, p, {
        title: type === 'epic' ? 'Sign-in' : 'Password reset',
        type,
        ...(type === 'epic' ? {} : { epic: 'GEN-1' }),
      }),
    ),
    person.map((p) => step(sprintCreate, p, {})),
    fc.tuple(person, fc.constantFrom('S1', 'S2')).map(([p, s]) => step(sprintStart, p, { id: s })),
    fc
      .tuple(person, fc.constantFrom(undefined, 'S2'))
      .map(([p, into]) => step(sprintClose, p, into === undefined ? {} : { into })),
  );
}

/** Runs the steps, letting refusals through and failing on anything else. */
async function play(board: TestBoard, steps: readonly Step[]): Promise<void> {
  for (const { operation, actor, input } of steps) {
    try {
      await board.run(operation, actor, input);
    } catch (error) {
      if (!isClaraError(error) || error.code === 'INTERNAL') throw error;
    }
  }
}

/** A board whose first tickets are an epic and three pieces of it with criteria. */
async function seeded(mode: ReviewMode, reviewer: string | null): Promise<TestBoard> {
  const board = testBoard({
    review: { mode, reviewer },
    checks: mode === 'gates' ? [{ name: 'test', run: 'npm test', timeout_s: 600 }] : [],
    stale_after_minutes: 100_000,
  });
  await board.storage.commit(
    [
      { type: 'write', path: GITIGNORE_PATH, content: GITIGNORE_TEXT },
      { type: 'write', path: GITATTRIBUTES_PATH, content: GITATTRIBUTES_TEXT },
    ],
    'clara: set up git',
  );
  await board.run(ticketCreate, PERSON, { title: 'Sign-in', type: 'epic' });
  for (const title of ['Email links', 'Sessions', 'Sign-out']) {
    await board.create(title, { epic: 'GEN-1', criteria: ['It works', 'It is tested'] });
  }
  return board;
}

function newest(events: readonly Event[], ticket: string, kind: string): Event | undefined {
  return events.findLast((event) => event.ticket === ticket && event.kind === kind);
}

/** Every claim in the log took a ticket that was free or already the claimer's. */
function checkHolders(events: readonly Event[]): void {
  events.forEach((event, index) => {
    if (event.kind !== 'claimed' || event.ticket === undefined) return;
    const before = replay(events.slice(0, index)).get(event.ticket);
    expect([undefined, event.actor], `${event.id} ${event.ticket}`).toContain(before?.assignee);
  });
}

/** Ids were handed out once each, in order, undone creates included. */
function checkIds(all: readonly Event[]): void {
  const created = all.filter((event) => event.kind === 'created').map((event) => event.ticket);
  expect(new Set(created).size).toBe(created.length);
  const numbers = created.map((ticket) => Number(ticket?.split('-')[1]));
  expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
}

/** Every move to done that a person did not make was an approval the mode allows. */
function checkDone(events: readonly Event[], mode: ReviewMode, reviewer: string | null): void {
  events.forEach((event, index) => {
    if (event.data?.to !== 'done' || event.ticket === undefined) return;
    if (!isAgentActor(event.actor) && event.actor !== 'system') return;
    const where = `${event.id} ${event.kind} ${event.ticket} by ${event.actor} in ${mode}`;
    const earlier = events.slice(0, index);
    const before = replay(earlier).get(event.ticket);
    if (event.actor === 'system' && event.kind === 'moved') {
      // An epic follows its tickets (rule 10): every other ticket of it is done.
      const type = newest(earlier, event.ticket, 'created')?.data?.type;
      expect(type, where).toBe('epic');
      return;
    }
    expect(event.kind, where).toBe('approved');
    expect(before?.status, where).toBe('in_review');
    if (event.actor === 'system') {
      expect(mode, where).toBe('gates');
      const completed = newest(earlier, event.ticket, 'completed');
      const verified = newest(earlier, event.ticket, 'verified');
      expect(verified?.data?.passed, where).toBe(true);
      expect(verified?.data?.commit, where).toBe(completed?.data?.commit);
      return;
    }
    expect(mode, where).toBe('agent');
    expect(event.actor, where).not.toBe(before?.assignee);
    expect(event.actor, where).not.toBe(newest(earlier, event.ticket, 'completed')?.actor);
    if (reviewer !== null) expect(event.actor, where).toBe(`agent:${reviewer}`);
  });
}

/** Replaying the log gives what the files say. */
async function checkReplay(board: TestBoard, events: readonly Event[]): Promise<void> {
  const state = await board.board();
  const replayed = replay(events);
  const files = new Map([...state.tickets, ...state.archived]);
  expect([...replayed.keys()].sort()).toEqual([...files.keys()].sort());
  for (const [ticketId, ticket] of files) {
    const fromLog = replayed.get(ticketId);
    const picked = {
      status: fromLog?.status,
      assignee: fromLog?.assignee,
      sprint: fromLog?.sprint,
      points: fromLog?.points,
      archived: fromLog?.archived,
    };
    expect(picked, ticketId).toEqual({
      status: ticket.status,
      assignee: ticket.assignee,
      sprint: ticket.sprint,
      points: ticket.points,
      archived: state.archived.has(ticketId),
    });
  }
}

const modes = fc.constantFrom<[ReviewMode, string | null]>(
  ['human', null],
  ['agent', null],
  ['agent', 'gemini'],
  ['gates', null],
);

describe('any sequence of operations', () => {
  it('by agents alone never reaches done without an approval the review mode allows', async () => {
    await fc.assert(
      fc.asyncProperty(modes, agentRun(), async ([mode, reviewer], steps) => {
        const board = await seeded(mode, reviewer);
        await play(board, steps);
        const all = await board.events();
        const events = effectiveEvents(all);
        if (mode === 'human') {
          const done = events.filter(
            (event) => event.data?.to === 'done' && event.actor !== PERSON,
          );
          expect(done).toEqual([]);
        }
        checkDone(events, mode, reviewer);
        checkHolders(events);
        checkIds(all);
        await checkReplay(board, events);
      }),
      { numRuns: RUNS },
    );
  });

  it('by people and agents keeps one holder, fresh ids, and a log that replays to the files', async () => {
    await fc.assert(
      fc.asyncProperty(
        modes,
        fc
          .array(
            fc.oneof(
              { weight: 2, arbitrary: agentStep().map((single) => [single]) },
              { weight: 1, arbitrary: agentWork() },
              { weight: 2, arbitrary: personStep().map((single) => [single]) },
            ),
            { minLength: 5, maxLength: 50 },
          )
          .map((groups) => groups.flat()),
        async ([mode, reviewer], steps) => {
          const board = await seeded(mode, reviewer);
          await play(board, steps);
          const all = await board.events();
          const events = effectiveEvents(all);
          checkDone(events, mode, reviewer);
          checkHolders(events);
          checkIds(all);
          await checkReplay(board, events);
          const { findings } = (await board.run(doctorCheck, PERSON, {})).value;
          expect(findings).toEqual([]);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
