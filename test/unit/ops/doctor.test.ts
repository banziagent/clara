import { describe, expect, it } from 'vitest';
import { replayMismatches } from '../../../library/doctor/checks.js';
import { fixedEnv } from '../../../library/env.js';
import {
  GITATTRIBUTES_PATH,
  GITATTRIBUTES_TEXT,
  GITIGNORE_PATH,
  GITIGNORE_TEXT,
} from '../../../library/format/paths.js';
import type { Config } from '../../../library/model/types.js';
import { activityList } from '../../../library/ops/activity.js';
import { doctorCheck, doctorFix, outsideCode } from '../../../library/ops/doctor.js';
import { sprintCreate } from '../../../library/ops/sprints.js';
import {
  ticketArchive,
  ticketLink,
  ticketList,
  ticketUpdate,
} from '../../../library/ops/tickets.js';
import { ticketClaim, ticketComplete, ticketMove } from '../../../library/ops/workflow.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';
import { type Files, mergeBranches } from '../../helpers/merge.js';

// -----------------------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------------------

/** A board as `clara init` leaves it, git files included. */
async function initialised(
  options: { attributes?: boolean; config?: Partial<Config> } = {},
): Promise<TestBoard> {
  const board = testBoard(options.config);
  const changes = [{ type: 'write' as const, path: GITIGNORE_PATH, content: GITIGNORE_TEXT }];
  if (options.attributes !== false) {
    changes.push({ type: 'write', path: GITATTRIBUTES_PATH, content: GITATTRIBUTES_TEXT });
  }
  await board.storage.commit(changes, 'clara: set up git');
  return board;
}

async function check(board: TestBoard) {
  return (await board.run(doctorCheck, PERSON, {})).value;
}

const codes = (findings: readonly { code: string }[]) => findings.map((finding) => finding.code);

/** Changes one file the way a person with an editor would. */
async function handEdit(board: TestBoard, path: string, change: (text: string) => string) {
  const text = board.storage.snapshot()[path];
  if (text === undefined) throw new Error(`${path} is not in the test board.`);
  await board.storage.commit([{ type: 'write', path, content: change(text) }], 'a hand edit');
}

function addField(line: string) {
  return (text: string) => text.replace(/^created: /m, `${line}\ncreated: `);
}

/** Replay of the log agrees with the files: the property doctor exists to restore. */
async function expectReplayAgrees(board: TestBoard) {
  const loaded = await board.board();
  expect(replayMismatches(loaded.tickets, loaded.archived, await board.events())).toEqual([]);
}

interface Merge {
  board: TestBoard;
  ours: Files;
  theirs: Files;
}

/**
 * Two branches from one board: `ours` works first, `theirs` half an hour later on a clone,
 * then git merges theirs into ours. The log merges line by line, as `.gitattributes` asks,
 * unless the board was set up without that line. With `sameSecond`, both branches start at
 * the same moment, so the same steps on each happen in the same second.
 */
async function merge(
  setup: (board: TestBoard) => Promise<unknown>,
  ours: (board: TestBoard) => Promise<unknown>,
  theirs: (board: TestBoard) => Promise<unknown>,
  options: { attributes?: boolean; sameSecond?: boolean } = {},
): Promise<Merge> {
  const base = await initialised(options);
  await setup(base);
  const start = base.storage.snapshot();
  const at = '2026-11-16T09:30:00Z';
  if (options.sameSecond) base.env.set(at);
  const clone = testBoard({}, { files: start, env: fixedEnv({ start: at, seed: 2 }) });
  await ours(base);
  await theirs(clone);
  const files = {
    ours: base.storage.snapshot(),
    theirs: clone.storage.snapshot(),
  };
  const union = options.attributes === false ? undefined : /^activity\//;
  const merged = mergeBranches(start, files.ours, files.theirs, union ? { union } : {});
  const env = fixedEnv({ start: '2026-11-16T10:00:00Z', seed: 7 });
  return { board: testBoard({}, { files: merged, env }), ...files };
}

// -----------------------------------------------------------------------------------------
// doctor.check
// -----------------------------------------------------------------------------------------

describe('doctor.check', () => {
  it('finds nothing wrong on a board only Clara has written', async () => {
    const board = await initialised();
    await board.run(sprintCreate, PERSON, { name: 'Sign-in week' });
    const epic = await board.create('Sign-in', { type: 'epic' });
    const links = await board.create('Email links', { epic, sprint: 'S1', points: 3 });
    const sessions = await board.create('Sessions', { epic, depends_on: [links] });
    await board.run(ticketClaim, AGENT, { id: links });
    await board.run(ticketComplete, AGENT, { id: links, summary: 'Links sign people in.' });
    await board.run(ticketMove, PERSON, { id: sessions, to: 'in_progress' });

    const result = await check(board);
    expect(result).toEqual({ findings: [], errors: 0, warnings: 0, fixable: 0 });
  });

  it('counts errors, warnings and what it can fix, and agents may ask', async () => {
    const board = testBoard();
    await board.create('Email links');
    await board.storage.commit(
      [{ type: 'write', path: 'tickets/GEN-7.md', content: '---\ntitle: [unclosed\n---\n' }],
      'a bad merge',
    );
    const { value } = await board.run(doctorCheck, AGENT, {});
    expect(codes(value.findings)).toEqual(['unreadable_file', 'git_setup', 'git_setup']);
    expect(value).toMatchObject({ errors: 1, warnings: 2, fixable: 2 });
    expect(value.findings[0]).toMatchObject({ severity: 'error', path: 'tickets/GEN-7.md' });
    expect(value.findings[0]?.fix).toBeUndefined();
  });

  it('does not take conflict markers quoted in a code block for a merge', async () => {
    const board = await initialised();
    await board.create('Explain merge conflicts', {
      description: 'Git writes:\n\n```\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n```\n',
    });
    expect((await check(board)).findings).toEqual([]);
  });
});

// -----------------------------------------------------------------------------------------
// doctor.fix on one branch
// -----------------------------------------------------------------------------------------

describe('doctor.fix', () => {
  it('is for people, and does nothing to a healthy board', async () => {
    const board = await initialised();
    await board.create('Email links');
    expect((await board.refuse(doctorFix, AGENT, {})).code).toBe('PERSON_ONLY');
    const result = await board.run(doctorFix, PERSON, {});
    expect(result.value).toEqual({ fixed: [], left: [] });
    expect(result.changed).toBe(false);
  });

  it('adds the lines git needs, keeping what the files already say', async () => {
    const board = testBoard();
    await board.storage.commit(
      [{ type: 'write', path: GITIGNORE_PATH, content: 'notes.txt' }],
      'a hand-made ignore file',
    );
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(codes(value.fixed)).toEqual(['git_setup', 'git_setup']);
    const files = board.storage.snapshot();
    expect(files[GITIGNORE_PATH]).toBe('notes.txt\n.cache/\n.local/\n');
    expect(files[GITATTRIBUTES_PATH]).toBe(GITATTRIBUTES_TEXT);
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'repaired',
      data: { fix: 'git', files: [GITATTRIBUTES_PATH, GITIGNORE_PATH] },
    });
    expect((await check(board)).findings).toEqual([]);
  });

  it('releases a claim nothing has been logged on for too long', async () => {
    const board = await initialised();
    const id = await board.create('Email links');
    await board.run(ticketClaim, AGENT, { id });
    board.env.advance(121 * 60 * 1000);

    const before = await check(board);
    expect(before.findings).toMatchObject([{ code: 'stale_claim', ticket: id }]);
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed).toMatchObject([{ code: 'stale_claim', ticket: id }]);
    const ticket = await board.ticket(id);
    expect(ticket.status).toBe('todo');
    expect(ticket.assignee).toBeUndefined();
    const released = (await board.events()).at(-1);
    expect(released).toMatchObject({ kind: 'released', ticket: id, actor: PERSON });
    expect(String(released?.data?.note)).toContain('clara doctor');
    expect((await check(board)).findings).toEqual([]);
  });

  it('leaves a long claim alone when the board turned flag_stale off', async () => {
    const automations = { epic_auto_done: true, flag_stale: false, sprint_digest: true };
    const board = await initialised({ config: { automations } });
    const id = await board.create('Email links');
    await board.run(ticketClaim, AGENT, { id });
    board.env.advance(121 * 60 * 1000);

    expect((await check(board)).findings).toEqual([]);
    expect((await board.run(doctorFix, PERSON, {})).value.fixed).toEqual([]);
    expect(await board.ticket(id)).toMatchObject({ status: 'in_progress', assignee: AGENT });
  });

  it('archives the later of two tickets made for one routine occurrence, if nobody started it', async () => {
    const board = await initialised();
    const first = await board.create('Audit the dependencies');
    const second = await board.create('Audit the dependencies');
    const third = await board.create('Audit the dependencies');
    for (const id of [first, second, third]) {
      await handEdit(board, `tickets/${id}.md`, addField('origin: routine:audit/2026-11-16'));
    }
    await board.run(ticketClaim, AGENT, { id: third });

    const before = await check(board);
    expect(before.findings.filter((f) => f.code === 'routine_twice')).toMatchObject([
      { ticket: second, fix: `Archives ${second}, the later copy.` },
      { ticket: third },
    ]);
    expect(before.findings.find((f) => f.ticket === third)?.fix).toBeUndefined();
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed.filter((f) => f.code === 'routine_twice')).toMatchObject([
      { ticket: second },
    ]);
    const loaded = await board.board();
    expect(loaded.archived.has(second)).toBe(true);
    expect(loaded.tickets.has(first)).toBe(true);
    expect(loaded.tickets.has(third)).toBe(true);
    expect(value.left.filter((f) => f.code === 'routine_twice')).toMatchObject([{ ticket: third }]);
    await expectReplayAgrees(board);
  });

  it('records a hand-edited status in the log, so history agrees with the files', async () => {
    const board = await initialised();
    const id = await board.create('Email links');
    await handEdit(board, `tickets/${id}.md`, (text) =>
      text.replace('status: todo', 'status: done'),
    );

    const { findings } = await check(board);
    expect(findings).toMatchObject([{ code: 'replay_mismatch', ticket: id, severity: 'warning' }]);
    expect(findings[0]?.message).toBe(`${id}: the file says status is done, the log says todo.`);

    await board.run(doctorFix, PERSON, {});
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'repaired',
      ticket: id,
      data: { fix: 'replay', to: 'done', assignee: null, sprint: null, archived: false },
    });
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('records a hand-edited estimate in the log, so burndown counts it (CLA-5)', async () => {
    const board = await initialised();
    const id = await board.create('Email links');
    await board.run(ticketUpdate, PERSON, { id, points: 3 });
    await handEdit(board, `tickets/${id}.md`, (text) => text.replace('points: 3', 'points: 8'));

    const { findings } = await check(board);
    expect(findings).toMatchObject([{ code: 'replay_mismatch', ticket: id, severity: 'warning' }]);
    expect(findings[0]?.message).toBe(`${id}: the file says points is 8, the log says 3.`);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed).toEqual([
      {
        code: 'replay_mismatch',
        ticket: id,
        message: `Recorded ${id} in the log as its file has it: todo, 8 points.`,
      },
    ]);
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'repaired',
      ticket: id,
      actor: PERSON,
      data: { fix: 'replay', to: 'todo', points: 8 },
    });
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);

    await handEdit(board, `tickets/${id}.md`, (text) => text.replace(/^points: 8\n/m, ''));
    expect((await check(board)).findings[0]?.message).toBe(
      `${id}: the file says points is nothing, the log says 8.`,
    );
  });

  it('records a deleted ticket file as gone, and never hands its number out again', async () => {
    const board = await initialised();
    await board.create('Email links');
    const gone = await board.create('Sessions');
    await board.storage.commit([{ type: 'delete', path: `tickets/${gone}.md` }], 'rm');

    expect((await check(board)).findings[0]?.message).toBe(
      `The log has ${gone}, but its file is gone.`,
    );
    await board.run(doctorFix, PERSON, {});
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'repaired',
      ticket: gone,
      data: { fix: 'replay', removed: true },
    });
    expect((await check(board)).findings).toEqual([]);
    expect(await board.create('Password reset')).toBe('GEN-3');
  });

  it('spaces out ranks that leave no room, keeping the order', async () => {
    const board = await initialised();
    for (const title of ['Email links', 'Sessions', 'Password reset']) await board.create(title);
    await handEdit(board, 'tickets/GEN-2.md', (text) => text.replace(/^rank: .*$/m, 'rank: a0'));
    const order = async () =>
      (await board.run(ticketList, PERSON, {})).value.tickets.map((ticket) => ticket.id);
    const before = await order();

    expect(codes((await check(board)).findings)).toEqual(['rank']);
    await board.run(doctorFix, PERSON, {});
    expect(await order()).toEqual(before);
    // `tickets` in event data is always a list of ids, here the ones that got a new rank.
    const repaired = (await board.events()).find((event) => event.data?.fix === 'ranks');
    const reranked = (repaired?.data?.tickets ?? []) as string[];
    expect(reranked).toEqual(expect.arrayContaining(['GEN-2']));
    expect(reranked.every((id) => /^GEN-\d$/.test(id))).toBe(true);
    expect((await board.ticket('GEN-2')).rank).not.toMatch(/0$/);
    expect((await check(board)).findings).toEqual([]);
  });

  it('leaves loops, broken references and unreadable files to a person', async () => {
    const board = await initialised();
    const first = await board.create('Email links');
    const second = await board.create('Sessions', { depends_on: [first] });
    await handEdit(
      board,
      `tickets/${first}.md`,
      addField(`depends_on: [${second}]\nlinks:\n  relates: [GEN-99]`),
    );
    await board.storage.commit(
      [
        { type: 'write', path: 'tickets/GEN-7.md', content: '---\ntitle: [unclosed\n---\n' },
        {
          type: 'write',
          path: 'sprints/S1.md',
          content: '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n',
        },
      ],
      'a bad merge',
    );

    const expected = [
      'merge_conflict',
      'unreadable_file',
      'dependency_cycle',
      'dangling_reference',
    ];
    expect(codes((await check(board)).findings)).toEqual(expected);
    const result = await board.run(doctorFix, PERSON, {});
    expect(result.value.fixed).toEqual([]);
    expect(codes(result.value.left)).toEqual(expected);
    expect(result.value.left[2]?.message).toBe(
      `These tickets depend on each other in a loop: ${first} > ${second} > ${first}.`,
    );
    expect(result.value.left[3]?.message).toBe(
      `${first} points at what is not on the board: links.relates GEN-99.`,
    );
    // Ids stay unique: the number in the unreadable file is taken.
    expect(await board.create('Password reset')).toBe('GEN-8');
  });
});

// -----------------------------------------------------------------------------------------
// After a merge
// -----------------------------------------------------------------------------------------

describe('doctor after a merge', () => {
  it('renumbers the newer of two tickets both branches made, and its references', async () => {
    const { board } = await merge(
      (base) => base.create('Sign-in page'),
      async (ours) => {
        await ours.create('Password reset');
        await ours.create('Reset email', { depends_on: ['GEN-2'] });
      },
      async (theirs) => {
        await theirs.create('Email links', { priority: 'p1' });
        await theirs.create('Link expiry', { depends_on: ['GEN-2'] });
        await theirs.run(ticketLink, PERSON, { id: 'GEN-1', kind: 'depends_on', target: 'GEN-2' });
      },
    );

    const before = await check(board);
    expect(before.findings).toMatchObject([
      { code: 'merge_conflict', path: 'tickets/GEN-2.md' },
      { code: 'merge_conflict', path: 'tickets/GEN-3.md' },
    ]);

    const { value, warnings } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed.map((fixed) => fixed.message)).toEqual([
      'GEN-2 was made on both branches. Kept "Password reset" as GEN-2 and gave "Email links" the number GEN-4.',
      'GEN-3 was made on both branches. Kept "Reset email" as GEN-3 and gave "Link expiry" the number GEN-5.',
    ]);
    expect(value.left).toEqual([]);
    expect(warnings).toEqual([
      'Check GEN-1: they point at a number that now belongs to the older ticket, and may have meant the renumbered one.',
    ]);

    expect(await board.ticket('GEN-2')).toMatchObject({ title: 'Password reset', priority: 'p2' });
    expect(await board.ticket('GEN-3')).toMatchObject({ depends_on: ['GEN-2'] });
    expect(await board.ticket('GEN-4')).toMatchObject({ title: 'Email links', priority: 'p1' });
    expect(await board.ticket('GEN-5')).toMatchObject({
      title: 'Link expiry',
      depends_on: ['GEN-4'],
    });
    const repaired = (await board.events()).filter((event) => event.kind === 'repaired');
    expect(repaired.map((event) => [event.ticket, event.data?.fix, event.data?.kept])).toEqual([
      ['GEN-2', 'conflict', 'ours'],
      ['GEN-3', 'conflict', 'ours'],
    ]);
    expect(repaired.every((event) => !('dropped' in (event.data ?? {})))).toBe(true);
    const renumbered = (await board.events()).filter((event) => event.kind === 'renumbered');
    expect(renumbered.map((event) => [event.ticket, event.data?.old_id])).toEqual([
      ['GEN-4', 'GEN-2'],
      ['GEN-5', 'GEN-3'],
    ]);
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
    expect(await board.create('Session timeout')).toBe('GEN-6');

    // Regression (CLA-43): each ticket's log has its own creation, under the number it had.
    const log = async (id: string) =>
      (await board.run(activityList, PERSON, { ticket: id })).value.events.map((event) => [
        event.ticket,
        event.kind,
        event.data?.title,
      ]);
    expect(await log('GEN-2')).toEqual([
      ['GEN-2', 'repaired', undefined],
      ['GEN-2', 'created', 'Password reset'],
    ]);
    expect(await log('GEN-4')).toEqual([
      ['GEN-4', 'renumbered', 'Email links'],
      ['GEN-2', 'created', 'Email links'],
    ]);
  });

  it('names a ticket that marks a renumbered one as its duplicate (CLA-8)', async () => {
    const { board } = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.create('Password reset'),
      async (theirs) => {
        await theirs.create('Sign-in form');
        await theirs.run(ticketLink, PERSON, { id: 'GEN-1', kind: 'duplicates', target: 'GEN-2' });
      },
    );

    const { value, warnings } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed.map((fixed) => fixed.message)).toEqual([
      'GEN-2 was made on both branches. Kept "Password reset" as GEN-2 and gave "Sign-in form" the number GEN-3.',
    ]);
    expect(warnings).toEqual([
      'Check GEN-1: they point at a number that now belongs to the older ticket, and may have meant the renumbered one.',
    ]);
    // Which ticket GEN-1 meant is a person's call, so its link is left as it was.
    expect((await board.ticket('GEN-1')).links.duplicates).toEqual(['GEN-2']);
    await expectReplayAgrees(board);
  });

  it('merges one ticket two branches changed: newer fields, state from the log', async () => {
    const { board } = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.run(ticketClaim, AGENT, { id: 'GEN-1' }),
      (theirs) => theirs.run(ticketUpdate, PERSON, { id: 'GEN-1', title: 'Sign-in page with SSO' }),
    );
    expect(codes((await check(board)).findings)).toEqual(['merge_conflict']);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed).toMatchObject([{ code: 'merge_conflict', ticket: 'GEN-1' }]);
    expect(value.fixed[0]?.message).toContain('kept the newer version (theirs)');
    expect(await board.ticket('GEN-1')).toMatchObject({
      title: 'Sign-in page with SSO',
      status: 'in_progress',
      assignee: AGENT,
      started: expect.any(String),
    });
    // The whole record of the repair (CLA-7): what kind it was, which side won, what the other
    // side had that is now only in git history, and the state the file ends in.
    expect((await board.events()).at(-1)).toMatchObject({ kind: 'repaired', ticket: 'GEN-1' });
    expect((await board.events()).at(-1)?.data).toEqual({
      fix: 'conflict',
      kept: 'theirs',
      dropped: ['title'],
      to: 'in_progress',
      assignee: AGENT,
      sprint: null,
      points: null,
      archived: false,
    });
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('rebuilds a ticket whose file a merge dropped, under a new number', async () => {
    const { board, ours } = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.create('Password reset'),
      (theirs) => theirs.create('Email links', { priority: 'p1', type: 'story' }),
    );
    // Someone resolved the conflict by taking their own side of the file.
    await handEdit(board, 'tickets/GEN-2.md', () => ours['tickets/GEN-2.md'] as string);

    const { findings } = await check(board);
    expect(findings).toMatchObject([{ code: 'duplicate_id', ticket: 'GEN-2', severity: 'error' }]);
    expect(findings[0]?.message).toBe(
      'GEN-2 was created twice, on two branches: "Password reset" by sherwin and "Email links" by sherwin. Only one has a file.',
    );
    expect(findings[0]?.fix).toBeDefined();

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed[0]?.message).toBe(
      'Rebuilt "Email links", the other GEN-2, as GEN-3 from the log. Its description was lost in the merge.',
    );
    const rebuilt = await board.ticket('GEN-3');
    expect(rebuilt).toMatchObject({ title: 'Email links', type: 'story', priority: 'p1' });
    expect(rebuilt.body).toContain('Rebuilt by `clara doctor`');
    expect((await board.ticket('GEN-2')).title).toBe('Password reset');
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('keeps both sides of a conflicted log when git was not told to merge it', async () => {
    const { board } = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.create('Password reset'),
      (theirs) => theirs.run(ticketUpdate, PERSON, { id: 'GEN-1', priority: 'p1' }),
      { attributes: false },
    );
    const log = 'activity/2026-11.jsonl';
    expect(board.storage.snapshot()[log]).toContain('<<<<<<<');
    expect(codes((await check(board)).findings)).toEqual(['merge_conflict', 'git_setup']);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed.map((fixed) => fixed.code)).toEqual(['merge_conflict', 'git_setup']);
    expect(board.storage.snapshot()[log]).not.toContain('<<<<<<<');
    const kinds = (await board.events()).map((event) => [event.kind, event.ticket]);
    expect(kinds).toEqual([
      ['created', 'GEN-1'],
      ['created', 'GEN-2'],
      ['updated', 'GEN-1'],
      ['repaired', undefined],
      ['repaired', undefined],
    ]);
    expect((await board.events()).at(-2)?.data).toEqual({
      fix: 'log',
      path: log,
      event_count: 3,
    });
    expect((await check(board)).findings).toEqual([]);
  });

  it('reopens an epic that one branch finished while the other added to it', async () => {
    const { board } = await merge(
      async (base) => {
        await base.create('Sign-in', { type: 'epic' });
        await base.create('Email links', { epic: 'GEN-1' });
      },
      (ours) => ours.run(ticketMove, PERSON, { id: 'GEN-2', to: 'done' }),
      (theirs) => theirs.create('Sessions', { epic: 'GEN-1' }),
    );
    expect((await board.ticket('GEN-1')).status).toBe('done');
    expect((await check(board)).findings).toMatchObject([{ code: 'epic_status', ticket: 'GEN-1' }]);

    await board.run(doctorFix, PERSON, {});
    expect((await board.ticket('GEN-1')).status).toBe('in_progress');
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'moved',
      ticket: 'GEN-1',
      actor: 'system',
      data: { from: 'done', to: 'in_progress', via: 'epic' },
    });
    expect((await check(board)).findings).toEqual([]);
  });
});

describe('doctor after a merge, harder cases', () => {
  it('renumbers an archived ticket with its holder, sprint and estimate, when ours is newer', async () => {
    const { board } = await merge(
      (base) => base.run(sprintCreate, PERSON, { name: 'Sign-in week' }),
      async (ours) => {
        ours.env.advance(60 * 60_000);
        await ours.create('Password reset', { sprint: 'S1', points: 3 });
        await ours.run(ticketClaim, AGENT, { id: 'GEN-1' });
        await ours.run(ticketArchive, PERSON, { id: 'GEN-1' });
      },
      async (theirs) => {
        await theirs.create('Email links');
        await theirs.run(ticketArchive, PERSON, { id: 'GEN-1' });
      },
    );
    expect((await check(board)).findings).toMatchObject([
      { code: 'merge_conflict', path: 'archive/GEN-1.md' },
    ]);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed.map((fixed) => fixed.message)).toEqual([
      'GEN-1 was made on both branches. Kept "Email links" as GEN-1 and gave "Password reset" the number GEN-2.',
    ]);
    const loaded = await board.board();
    expect(loaded.archived.get('GEN-1')?.title).toBe('Email links');
    expect(loaded.archived.get('GEN-2')).toMatchObject({
      title: 'Password reset',
      assignee: AGENT,
      sprint: 'S1',
      points: 3,
      status: 'in_progress',
    });
    expect((await board.events()).find((event) => event.kind === 'renumbered')?.data).toMatchObject(
      { old_id: 'GEN-1', assignee: AGENT, sprint: 'S1', points: 3, archived: true },
    );
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('moves the epic a renumbered ticket belongs to along with it', async () => {
    const { board } = await merge(
      async () => {},
      async (ours) => {
        await ours.create('Password reset');
        await ours.create('Reset email');
      },
      async (theirs) => {
        await theirs.create('Sign-in', { type: 'epic' });
        await theirs.create('Email links', { epic: 'GEN-1' });
      },
    );
    await board.run(doctorFix, PERSON, {});
    expect(await board.ticket('GEN-3')).toMatchObject({ title: 'Sign-in', type: 'epic' });
    expect(await board.ticket('GEN-4')).toMatchObject({ title: 'Email links', epic: 'GEN-3' });
    expect((await board.ticket('GEN-2')).epic).toBeUndefined();
    expect((await check(board)).findings).toEqual([]);
  });

  it('keeps our newer edit of one ticket, with the state the log ends on', async () => {
    const { board } = await merge(
      (base) => base.create('Sign-in page'),
      async (ours) => {
        ours.env.advance(60 * 60_000);
        await ours.run(ticketUpdate, PERSON, { id: 'GEN-1', title: 'Sign-in page with SSO' });
      },
      (theirs) => theirs.run(ticketClaim, AGENT, { id: 'GEN-1' }),
    );
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed[0]?.message).toContain('kept the newer version (ours)');
    expect(await board.ticket('GEN-1')).toMatchObject({
      title: 'Sign-in page with SSO',
      status: 'in_progress',
      assignee: AGENT,
      started: expect.any(String),
    });
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('settles a conflict in a description alone, keeping our side', async () => {
    const board = await initialised();
    const id = await board.create('Email links');
    await handEdit(
      board,
      'tickets/GEN-1.md',
      (text) =>
        `${text}<<<<<<< HEAD\nLinks last a day.\n=======\nLinks last an hour.\n>>>>>>> theirs\n`,
    );
    expect((await board.ticket(id)).title).toBe('Email links');
    expect((await check(board)).findings).toMatchObject([
      { code: 'merge_conflict', path: 'tickets/GEN-1.md' },
    ]);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed[0]?.message).toBe(
      "GEN-1: kept the newer version (ours); the other side's body is in git history.",
    );
    expect((await board.ticket(id)).body).toContain('Links last a day.');
    expect((await check(board)).findings).toEqual([]);
  });

  it('leaves a conflicted ticket to a person when a side does not read', async () => {
    const board = await initialised();
    await board.create('Email links');
    await handEdit(board, 'tickets/GEN-1.md', (text) =>
      text.replace(
        /^title: .*$/m,
        '<<<<<<< HEAD\ntitle: [unclosed\n=======\ntitle: Links\n>>>>>>> b',
      ),
    );
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed).toEqual([]);
    expect(codes(value.left)).toEqual(['merge_conflict']);
    expect(await board.create('Sessions')).toBe('GEN-2');
  });

  it('keeps both sides of a log, and points at a line that does not read', async () => {
    const board = await initialised();
    await board.create('Email links');
    const log = 'activity/2026-11.jsonl';
    await handEdit(
      board,
      log,
      (text) => `${text}<<<<<<< HEAD\nnot json\n=======\n{"broken":\n>>>>>>> theirs\n`,
    );
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed[0]?.message).toBe(`Kept the events from both sides of ${log}: 1 in all.`);
    expect(value.left.map((finding) => [finding.code, finding.path])).toEqual([
      ['unreadable_file', log],
      ['unreadable_file', log],
    ]);
    expect(value.left[0]?.hint).toBe(
      'Fix or delete that line. Every line of the log is one JSON object.',
    );
  });

  it('keeps both of two tickets the branches made with one number in the same second (CLA-36)', async () => {
    const { board, ours, theirs } = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.create('Password reset'),
      async (theirs) => {
        await theirs.create('Email links', { priority: 'p1' });
        // Renamed later, so its title no longer matches what its creation recorded.
        await theirs.run(ticketUpdate, PERSON, { id: 'GEN-2', title: 'Magic email links' });
      },
      { sameSecond: true },
    );
    expect(ours['tickets/GEN-2.md']).toContain('created: 2026-11-16T09:30:00Z');
    expect(theirs['tickets/GEN-2.md']).toContain('created: 2026-11-16T09:30:00Z');

    const { value } = await board.run(doctorFix, PERSON, {});
    // Ours keeps the number when neither is older.
    expect(value.fixed.map((fixed) => fixed.message)).toEqual([
      'GEN-2 was made on both branches. Kept "Password reset" as GEN-2 and gave "Magic email links" the number GEN-3.',
    ]);
    expect(await board.ticket('GEN-2')).toMatchObject({ title: 'Password reset', priority: 'p2' });
    expect(await board.ticket('GEN-3')).toMatchObject({
      title: 'Magic email links',
      priority: 'p1',
    });
    // The renumbering moves the creation that made "Email links", not the other one.
    const events = await board.events();
    const made = events.find(
      (event) => event.kind === 'created' && event.data?.title === 'Email links',
    );
    expect(events.find((event) => event.kind === 'renumbered')?.data?.event).toBe(made?.id);
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('rebuilds the other of two same-second tickets when a merge kept one file', async () => {
    for (const keep of ['ours', 'theirs'] as const) {
      const merged = await merge(
        (base) => base.create('Sign-in page'),
        (ours) => ours.create('Password reset'),
        (theirs) => theirs.create('Email links', { priority: 'p1' }),
        { sameSecond: true },
      );
      const { board } = merged;
      await handEdit(board, 'tickets/GEN-2.md', () => merged[keep]['tickets/GEN-2.md'] as string);
      const [kept, other] =
        keep === 'ours' ? ['Password reset', 'Email links'] : ['Email links', 'Password reset'];

      expect((await check(board)).findings[0]?.fix).toBeDefined();
      const { value } = await board.run(doctorFix, PERSON, {});
      expect(value.fixed[0]?.message, keep).toBe(
        `Rebuilt "${other}", the other GEN-2, as GEN-3 from the log. Its description was lost in the merge.`,
      );
      expect((await board.ticket('GEN-2')).title, keep).toBe(kept);
      expect((await board.ticket('GEN-3')).title, keep).toBe(other);
      await expectReplayAgrees(board);
      expect((await check(board)).findings, keep).toEqual([]);
    }
  });

  it('leaves two same-second tickets to a person when the file left says neither title', async () => {
    const merged = await merge(
      (base) => base.create('Sign-in page'),
      (ours) => ours.create('Password reset'),
      (theirs) => theirs.create('Email links'),
      { sameSecond: true },
    );
    const { board } = merged;
    // The merge kept our file, and someone renamed it since: nothing says which creation it was.
    await handEdit(board, 'tickets/GEN-2.md', () =>
      (merged.ours['tickets/GEN-2.md'] as string).replace('Password reset', 'Reset flow'),
    );

    const { findings } = await check(board);
    expect(findings).toMatchObject([{ code: 'duplicate_id', ticket: 'GEN-2' }]);
    expect(findings[0]?.fix).toBeUndefined();
    expect(findings[0]?.hint).toBe(
      'Both were made in the same second and the file no longer says which it is. Make the other again with `clara add`.',
    );
    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed).toEqual([]);
    expect((await board.ticket('GEN-2')).title).toBe('Reset flow');
  });

  it('rebuilds a lost ticket from what its creation recorded, and fills in the rest', async () => {
    const board = await initialised();
    await board.run(sprintCreate, PERSON, {});
    const epic = await board.create('Sign-in', { type: 'epic' });
    await board.create('Email links', { epic });
    const log = 'activity/2026-11.jsonl';
    const lost = {
      v: 1,
      id: '01JZZZZZZZZZZZZZZZZZZZZZZZ',
      ts: '2026-11-15T09:00:00Z',
      actor: 'agent:codex',
      kind: 'created',
      ticket: 'GEN-2',
      data: {
        type: 'saga',
        status: 'in_progress',
        priority: 'urgent',
        assignee: 'agent:codex',
        sprint: 'S1',
        epic,
        points: 2,
      },
    };
    await handEdit(board, log, (text) => `${text}${JSON.stringify(lost)}\n`);

    const { value } = await board.run(doctorFix, PERSON, {});
    expect(value.fixed[0]?.message).toBe(
      'Rebuilt a ticket, the other GEN-2, as GEN-3 from the log. Its description was lost in the merge.',
    );
    expect(await board.ticket('GEN-3')).toMatchObject({
      title: 'Ticket made as GEN-2',
      type: 'task',
      status: 'in_progress',
      priority: 'p2',
      assignee: 'agent:codex',
      sprint: 'S1',
      epic,
      points: 2,
    });
    await expectReplayAgrees(board);
    expect((await check(board)).findings).toEqual([]);
  });

  it('closes an epic whose last tickets were finished on two branches', async () => {
    const { board } = await merge(
      async (base) => {
        await base.create('Sign-in', { type: 'epic' });
        await base.create('Email links', { epic: 'GEN-1' });
        await base.create('Sessions', { epic: 'GEN-1' });
      },
      (ours) => ours.run(ticketMove, PERSON, { id: 'GEN-2', to: 'done' }),
      (theirs) => theirs.run(ticketMove, PERSON, { id: 'GEN-3', to: 'done' }),
    );
    expect((await board.ticket('GEN-1')).status).toBe('todo');
    await board.run(doctorFix, PERSON, {});
    expect(await board.ticket('GEN-1')).toMatchObject({
      status: 'done',
      completed: expect.any(String),
    });
    expect((await check(board)).findings).toEqual([]);
  });
});

describe('outsideCode', () => {
  it('blanks fenced code, whichever fence it uses, and keeps the rest', () => {
    const body = ['a', '```ts', 'b', '```', 'c', '~~~~', 'd', '~~~', 'e', '~~~~', 'f'].join('\n');
    expect(outsideCode(body)).toBe(['a', '', '', '', 'c', '', '', '', '', '', 'f'].join('\n'));
  });

  it('blanks everything after a fence that never closes', () => {
    expect(outsideCode('a\n```\nb\nc')).toBe('a\n\n\n');
  });
});
