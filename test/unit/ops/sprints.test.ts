import { describe, expect, it } from 'vitest';
import { serializeConfig } from '../../../library/format/config.js';
import {
  releaseCreate,
  releaseList,
  releaseShip,
  sprintClose,
  sprintCreate,
  sprintList,
  sprintShow,
  sprintStart,
  sprintUpdate,
} from '../../../library/ops/sprints.js';
import { ticketArchive, ticketUpdate } from '../../../library/ops/tickets.js';
import { ticketMove } from '../../../library/ops/workflow.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';
import { makeConfig } from '../../helpers/factory.js';

/** A board with an active sprint S1 holding two tickets, one of them done. */
async function sprintUnderWay(board: TestBoard) {
  await board.run(sprintCreate, PERSON, { name: 'Sign-in week', goal: 'People can sign in.' });
  const done = await board.create('Email links', { sprint: 'S1', points: 3 });
  const open = await board.create('Sessions', { sprint: 'S1', points: 5 });
  await board.run(sprintStart, PERSON, { id: 'S1' });
  await board.run(ticketMove, PERSON, { id: done, to: 'done' });
  return { done, open };
}

describe('sprint.create and sprint.update', () => {
  it('numbers sprints and names them after the number by default', async () => {
    const board = testBoard();
    const first = await board.run(sprintCreate, PERSON, {});
    const second = await board.run(sprintCreate, PERSON, { name: 'Launch', start: '2026-11-23' });
    expect(first.value.sprint).toMatchObject({ id: 'S1', name: 'Sprint 1', status: 'planned' });
    expect(second.value.sprint).toMatchObject({ id: 'S2', name: 'Launch', start: '2026-11-23' });
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'sprint_created',
      data: { sprint: 'S2', name: 'Launch' },
    });
  });

  it('refuses an end before the start, on create and on update', async () => {
    const board = testBoard();
    const window = { start: '2026-11-30', end: '2026-11-23' };
    expect((await board.refuse(sprintCreate, PERSON, window)).code).toBe('INVALID_INPUT');
    await board.run(sprintCreate, PERSON, { start: '2026-11-23' });
    expect((await board.refuse(sprintUpdate, PERSON, { id: 'S1', end: '2026-11-20' })).code).toBe(
      'INVALID_INPUT',
    );
  });

  it('changes the fields given, clears with null, and records which', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, { goal: 'Ship sign-in.', start: '2026-11-23' });
    const { value } = await board.run(sprintUpdate, PERSON, {
      id: 's1',
      name: 'Sign-in',
      goal: null,
      notes: 'Bharat is out on Friday.',
    });
    expect(value.sprint).toMatchObject({ name: 'Sign-in', body: 'Bharat is out on Friday.' });
    expect(value.sprint.goal).toBeUndefined();
    expect((await board.events()).at(-1)?.data).toEqual({
      sprint: 'S1',
      fields: ['name', 'goal', 'body'],
      // The old and new values, so the history says what changed (D-161).
      from: { name: 'Sprint 1', goal: 'Ship sign-in.' },
      to: { name: 'Sign-in', goal: null },
    });
    expect((await board.run(sprintUpdate, PERSON, { id: 'S1', name: 'Sign-in' })).changed).toBe(
      false,
    );
  });

  it('is open to an agent planning the work for a person (D-157)', async () => {
    const { value } = await testBoard().run(sprintCreate, AGENT, {});
    expect(value).toBeDefined();
  });
});

describe('sprint.start', () => {
  it('records the commitment and today as the start', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, {});
    await board.create('Email links', { sprint: 'S1', points: 3 });
    await board.create('Sessions', { sprint: 'S1' });
    const { value } = await board.run(sprintStart, PERSON, { id: 'S1' });
    expect(value.sprint).toMatchObject({
      status: 'active',
      start: '2026-11-16',
      commitment: { tickets: ['GEN-1', 'GEN-2'], points: 3 },
    });
    expect((await board.events()).at(-1)?.data).toEqual({
      sprint: 'S1',
      tickets: ['GEN-1', 'GEN-2'],
      total_points: 3,
    });
  });

  it('warns when the sprint is empty, and allows one active sprint', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, {});
    await board.run(sprintCreate, PERSON, {});
    const { warnings } = await board.run(sprintStart, PERSON, { id: 'S1' });
    expect(warnings).toEqual(['S1 starts with no open tickets in it.']);
    expect((await board.refuse(sprintStart, PERSON, { id: 'S2' })).code).toBe(
      'SPRINT_ACTIVE_EXISTS',
    );
  });
});

describe('sprint.close', () => {
  it('writes no report when the board turned sprint_digest off, and records the result', async () => {
    const automations = { epic_auto_done: true, flag_stale: true, sprint_digest: false };
    const board = testBoard({ automations });
    const { done, open } = await sprintUnderWay(board);
    const before = (await board.run(sprintShow, AGENT, {})).value.sprint.body;
    const { value } = await board.run(sprintClose, PERSON, {});
    expect(value.sprint.body).toBe(before);
    expect(value.sprint.body).not.toContain('## Report');
    expect(value.sprint.result).toEqual({ done: [done], returned: [open], points: 3 });
  });

  it('records the result, writes the report and takes unfinished work out', async () => {
    const board = testBoard();
    const { done, open } = await sprintUnderWay(board);
    await board.run(ticketMove, PERSON, { id: open, to: 'in_progress' });
    const { value } = await board.run(sprintClose, PERSON, {});
    expect(value.sprint).toMatchObject({
      status: 'closed',
      result: { done: [done], returned: [open], points: 3 },
    });
    expect(value.sprint.body).toContain('## Report');
    expect(value.sprint.body).toContain('Returned to the backlog');
    const left = await board.ticket(open);
    expect(left.sprint).toBeUndefined();
    expect(left.status).toBe('in_progress');
    expect((await board.ticket(done)).sprint).toBe('S1');
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'sprint_closed',
      data: { sprint: 'S1', done: [done], returned: [open], total_points: 3 },
    });
  });

  it('carries unfinished work into a planned sprint', async () => {
    const board = testBoard();
    const { open } = await sprintUnderWay(board);
    await board.run(sprintCreate, PERSON, {});
    await board.run(sprintClose, PERSON, { into: 'S2' });
    expect((await board.ticket(open)).sprint).toBe('S2');
    expect((await board.events()).at(-1)?.data).toMatchObject({ into: 'S2' });
  });

  it('carries work only into a planned sprint', async () => {
    const board = testBoard();
    await sprintUnderWay(board);
    const error = await board.refuse(sprintClose, PERSON, { into: 'S1' });
    expect(error.code).toBe('SPRINT_STATUS');
  });

  it('needs an active sprint, or one named that can close', async () => {
    const board = testBoard();
    expect((await board.refuse(sprintClose, PERSON, {})).code).toBe('NOT_FOUND');
    await board.run(sprintCreate, PERSON, {});
    expect((await board.refuse(sprintClose, PERSON, { id: 'S1' })).code).toBe('SPRINT_STATUS');
  });
});

describe('reading sprints', () => {
  it('lists every sprint in number order with its counts', async () => {
    const board = testBoard();
    await sprintUnderWay(board);
    for (let i = 0; i < 9; i++) await board.run(sprintCreate, PERSON, {});
    const { value } = await board.run(sprintList, AGENT, {});
    expect(value.sprints.map((sprint) => sprint.id).slice(0, 3)).toEqual(['S1', 'S2', 'S3']);
    expect(value.sprints.at(-1)?.id).toBe('S10');
    expect(value.sprints[0]).toMatchObject({ tickets: 2, done: 1, points: 8 });
  });

  it('shows the active sprint by default, archived tickets included', async () => {
    const board = testBoard();
    const { done } = await sprintUnderWay(board);
    await board.run(ticketArchive, PERSON, { id: done });
    const { value } = await board.run(sprintShow, AGENT, {});
    expect(value).toMatchObject({ done: 1, points: 8, points_done: 3 });
    expect(value.tickets).toHaveLength(2);
  });

  it('says when no sprint is active', async () => {
    const error = await testBoard().refuse(sprintShow, AGENT, {});
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('clara sprint start');
  });
});

describe('releases', () => {
  it('ships with a changelog of the done tickets, and warns about the rest', async () => {
    const board = testBoard();
    await board.run(releaseCreate, PERSON, { id: 'v0.3.0', name: 'Sign-in', date: '2026-12-01' });
    const shipped = await board.create('Email links', { release: 'v0.3.0', type: 'story' });
    const late = await board.create('Sessions', { release: 'v0.3.0' });
    await board.run(ticketMove, PERSON, { id: shipped, to: 'done' });

    const { value, warnings } = await board.run(releaseShip, PERSON, { id: 'v0.3.0' });
    expect(warnings).toEqual([`1 ticket(s) in v0.3.0 are not done: ${late}.`]);
    expect(value.release).toMatchObject({ status: 'released' });
    expect(value.release.released).toMatch(/^2026-11-16T\d\d:\d\d:\d\dZ$/);
    expect(value.release.body).toContain(`- ${shipped} Email links (story)`);
    expect(value.release.body).not.toContain(late);
    expect((await board.events()).at(-1)?.data).toEqual({ release: 'v0.3.0', tickets: [shipped] });
  });

  it('refuses a second release with the same name, and shipping twice', async () => {
    const board = testBoard();
    await board.run(releaseCreate, PERSON, { id: 'v1' });
    expect((await board.refuse(releaseCreate, PERSON, { id: 'v1' })).code).toBe('ALREADY_EXISTS');
    await board.run(releaseShip, PERSON, { id: 'v1' });
    expect((await board.refuse(releaseShip, PERSON, { id: 'v1' })).message).toBe(
      'v1 shipped on 2026-11-16.',
    );
    expect((await board.refuse(releaseShip, PERSON, { id: 'v2' })).code).toBe('NOT_FOUND');
  });

  it('lists releases oldest first, with their counts', async () => {
    const board = testBoard();
    await board.run(releaseCreate, PERSON, { id: 'v2' });
    await board.run(releaseCreate, PERSON, { id: 'v1' });
    const id = await board.create('Email links', { release: 'v1' });
    await board.run(ticketUpdate, PERSON, { id, release: 'v2' });
    const { value } = await board.run(releaseList, AGENT, {});
    expect(value.releases.map((release) => [release.id, release.tickets])).toEqual([
      ['v2', 1],
      ['v1', 0],
    ]);
  });
});

// Regression (M1 review): a file that is there but cannot be read made every create of that
// kind fail with CONFLICT and "Run the command again", which never helped.
describe('creating next to a file that cannot be read', () => {
  const conflicted =
    '---\nname: <<<<<<< HEAD\n  Week 1\n=======\n  First week\n>>>>>>> theirs\n---\n';

  it('gives a new sprint the next number after an unreadable sprint file', async () => {
    const board = testBoard();
    await board.storage.commit(
      [{ type: 'write', path: 'sprints/S1.md', content: conflicted }],
      'merge',
    );
    const created = await board.run(sprintCreate, PERSON, { name: 'Sign-in week' });
    expect(created.value.sprint.id).toBe('S2');
    expect(board.storage.snapshot()['sprints/S1.md']).toBe(conflicted);
  });

  it('refuses to write over an unreadable release, names the file, and does not retry', async () => {
    const board = testBoard();
    await board.storage.commit(
      [{ type: 'write', path: 'releases/v0.3.0.md', content: conflicted }],
      'merge',
    );
    const error = await board.refuse(releaseCreate, PERSON, { id: 'v0.3.0' });
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toBe(
      'releases/v0.3.0.md is already there but cannot be read, so Clara will not write over it.',
    );
    expect(error.hint).toContain('`clara doctor` lists every file it cannot read.');
    expect(board.sleeps).toEqual([]);
    expect(board.storage.snapshot()['releases/v0.3.0.md']).toBe(conflicted);
  });

  it('refuses a release whose name differs only in case from one that exists', async () => {
    const board = testBoard();
    await board.run(releaseCreate, PERSON, { id: 'v1-beta' });
    const error = await board.refuse(releaseCreate, PERSON, { id: 'V1-Beta' });
    expect(error.code).toBe('ALREADY_EXISTS');
    expect(error.message).toBe(
      'releases/V1-Beta.md would clash with releases/v1-beta.md: the names differ only in case, and on macOS and Windows they are one file.',
    );
  });
});

describe('sprint notes in the brain (D-171)', () => {
  it('writes a planning note on start and a retro note on close, linked to the tickets', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, { name: 'Sign-in week', goal: 'People can sign in.' });
    const done = await board.create('Email links', { sprint: 'S1', points: 3 });
    const open = await board.create('Sessions', { sprint: 'S1', points: 5 });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    const files = () => board.storage.snapshot();
    const planning = Object.keys(files()).find((path) => path.endsWith('sign-in-week-planning.md'));
    expect(planning).toMatch(/^meetings\/\d{4}-\d{2}-\d{2}-sign-in-week-planning\.md$/);
    const plan = files()[planning as string] as string;
    expect(plan).toContain('meeting: planning');
    expect(plan).toContain('**Goal:** People can sign in.');
    expect(plan).toContain('Committed to 2 tickets and 8 points:');
    expect(plan).toContain(`- [[${done}]] Email links (3)`);
    expect(plan).toContain(`[[people/${PERSON}|${PERSON}]]`);

    await board.run(ticketMove, PERSON, { id: done, to: 'done' });
    await board.run(sprintClose, PERSON, {});
    const retro = Object.keys(files()).find((path) => path.endsWith('sign-in-week-retro.md'));
    const text = files()[retro as string] as string;
    expect(text).toContain('meeting: retro');
    expect(text).toContain(`- [[${done}]] Email links (3)`);
    expect(text).toContain(`- [[${open}]] Sessions (5)`);
    expect(text).toContain('## What went well');
    expect(files()['log.md']).toContain('meeting | Sign-in week retro');
  });

  it('writes neither when the board says brain.remember is false', async () => {
    const board = testBoard(
      {},
      {
        files: {
          'config.json': serializeConfig({ ...makeConfig(), brain: { remember: false } }),
        },
      },
    );
    await board.run(sprintCreate, PERSON, {});
    await board.create('Email links', { sprint: 'S1' });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    await board.run(sprintClose, PERSON, {});
    expect(
      Object.keys(board.storage.snapshot()).filter((path) => path.startsWith('meetings/')),
    ).toEqual([]);
  });
});
