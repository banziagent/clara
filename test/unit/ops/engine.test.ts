import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fixedEnv } from '../../../library/env.js';
import { fail } from '../../../library/errors.js';
import { logPathFor, serializeEvent } from '../../../library/format/events.js';
import { ticketPath } from '../../../library/format/paths.js';
import { serializeTicket } from '../../../library/format/ticket.js';
import { makeEvent } from '../../../library/log/log.js';
import type { EventKind } from '../../../library/model/types.js';
import { activityUndo } from '../../../library/ops/activity.js';
import { defineOperation } from '../../../library/ops/define.js';
import { commitMessage, execute, MAX_ATTEMPTS } from '../../../library/ops/engine.js';
import { projectInit, viewSave } from '../../../library/ops/project.js';
import { ticketCreate, ticketUpdate } from '../../../library/ops/tickets.js';
import { UNDO_LIMIT, UNDO_PREFIX } from '../../../library/ops/undo-store.js';
import { ticketClaim } from '../../../library/ops/workflow.js';
import { memoryLocalStore, memoryStorage } from '../../../library/storage/memory.js';
import type { Storage } from '../../../library/storage/types.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

const nothing = z.strictObject({});

describe('who may call an operation', () => {
  it('refuses an agent a person-only operation, and says what to do instead', async () => {
    const personOnly = defineOperation({
      name: 'test.person_only',
      title: 'Sign the release',
      description: 'An operation only a person may call.',
      input: nothing,
      output: z.object({}),
      callers: ['person'],
      doors: [],
      readOnly: true,
      run: () => ({}),
    });
    const board = testBoard();
    const error = await board.refuse(personOnly, AGENT);
    expect(error.code).toBe('PERSON_ONLY');
    expect(error.message).toBe('Only a person can sign the release.');
    expect(error.details).toEqual({ operation: 'test.person_only' });
  });

  it('lets an agent save a view, as it may do everything but approve (D-157)', async () => {
    const board = testBoard();
    const { value } = await board.run(viewSave, AGENT, { name: 'mine', query: 'status:todo' });
    expect(value).toBeDefined();
  });

  it('refuses a person an agent-only operation', async () => {
    const agentOnly = defineOperation({
      name: 'test.agent_only',
      title: 'Report in',
      description: 'An operation only an agent may call.',
      input: nothing,
      output: z.object({}),
      callers: ['agent'],
      doors: [],
      readOnly: true,
      run: () => ({}),
    });
    const board = testBoard();
    const error = await board.refuse(agentOnly, PERSON);
    expect(error.code).toBe('AGENT_ONLY');
    expect(error.hint).toContain('--as agent:');
  });

  it('lets nobody act as system', async () => {
    const board = testBoard();
    const error = await board.refuse(ticketCreate, 'system', { title: 'Sneak in' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toContain('system');
  });

  it('refuses an actor name that is not one', async () => {
    const board = testBoard();
    const error = await board.refuse(ticketCreate, 'agent:', { title: 'Nameless' });
    expect(error.code).toBe('INVALID_INPUT');
  });
});

describe('input', () => {
  it('names every bad field, with the operation', async () => {
    const board = testBoard();
    const error = await board.refuse(ticketCreate, PERSON, {
      title: '',
      points: -1,
      colour: 'red',
    });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/^ticket\.create: /);
    const issues = (error.details?.issues ?? []) as { path: string }[];
    expect(issues.map((issue) => issue.path).sort()).toEqual(['', 'points', 'title']);
  });

  it('refuses text with a lone surrogate anywhere in it', async () => {
    const board = testBoard();
    for (const input of [
      { title: 'Broken \uD800 text' },
      { title: 'Fine', labels: ['ok', '\uDC00'] },
      { title: 'Fine', description: 'tail \uDBFF' },
    ]) {
      const error = await board.refuse(ticketCreate, PERSON, input);
      expect(error.code).toBe('INVALID_INPUT');
      expect(error.message).toContain('surrogate');
    }
  });

  it('accepts a proper surrogate pair', async () => {
    const board = testBoard();
    const id = await board.create('Ship the 🚀 launch post');
    expect((await board.ticket(id)).title).toBe('Ship the \u{1F680} launch post');
  });

  it('treats missing input as an empty object', async () => {
    const board = testBoard();
    const result = await execute(activityUndo, board.session, PERSON, undefined).catch(
      (error: unknown) => error,
    );
    expect(result).toMatchObject({ code: 'UNDO_EMPTY' });
  });
});

describe('commits', () => {
  it('commits each change once, with a message that says what happened and who did it', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    await board.run(ticketClaim, AGENT, { id });
    expect(board.storage.messages).toEqual([
      `clara: ${id} created (sherwin)`,
      `clara: ${id} claimed (agent:claude)`,
    ]);
  });

  it('commits nothing when nothing changes', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const before = board.storage.snapshot();
    const result = await board.run(ticketUpdate, PERSON, { id, title: 'Add email sign-in' });
    expect(result.changed).toBe(false);
    expect(result.events).toEqual([]);
    expect(board.storage.snapshot()).toEqual(before);
    expect(board.storage.messages).toHaveLength(1);
  });

  it('returns the new version after a change, and the read version after none', async () => {
    const board = testBoard();
    const first = await board.run(ticketCreate, PERSON, { title: 'One' });
    expect(first.changed).toBe(true);
    expect(first.version).toBe(await board.storage.version());
    const same = await board.run(ticketUpdate, PERSON, { id: first.value.ticket.id, title: 'One' });
    expect(same.version).toBe(first.version);
  });

  it('names the first event and counts the rest', () => {
    const env = fixedEnv();
    const event = (kind: EventKind, data: Record<string, unknown> = {}) =>
      makeEvent(env, PERSON, kind, { ticket: 'GEN-1', data });
    expect(commitMessage([event('moved', { from: 'todo', to: 'done' })], PERSON)).toBe(
      'clara: GEN-1 moved to done (sherwin)',
    );
    expect(commitMessage([event('sprint_started'), event('moved')], 'bharat')).toBe(
      'clara: GEN-1 sprint started and 1 more (bharat)',
    );
    expect(commitMessage([], PERSON)).toBe('clara: update (sherwin)');
  });

  it('refuses a read-only operation that changes the board', async () => {
    const leaky = defineOperation({
      name: 'test.leaky',
      title: 'Look around',
      description: 'Claims to only read.',
      input: nothing,
      output: z.object({}),
      callers: ['person'],
      doors: [],
      readOnly: true,
      run(tx) {
        tx.emit('commented', { ticket: 'GEN-1', data: { text: 'hi' } });
        return {};
      },
    });
    const error = await testBoard().refuse(leaky, PERSON);
    expect(error.code).toBe('INTERNAL');
    expect(error.message).toContain('read-only');
  });

  it('refuses a change with no event in the log', async () => {
    const silent = defineOperation({
      name: 'test.silent',
      title: 'Change quietly',
      description: 'Writes without saying so.',
      input: nothing,
      output: z.object({}),
      callers: ['person'],
      doors: [],
      readOnly: false,
      run(tx) {
        tx.saveView('quiet', { name: 'quiet', query: 'status:todo', layout: 'list' });
        return {};
      },
    });
    const board = testBoard();
    const error = await board.refuse(silent, PERSON);
    expect(error.code).toBe('INTERNAL');
    expect(board.storage.messages).toEqual([]);
  });

  it('checks results against the output schema when asked to', async () => {
    const liar = defineOperation({
      name: 'test.liar',
      title: 'Count',
      description: 'Returns the wrong shape.',
      input: nothing,
      output: z.object({ count: z.number() }),
      callers: ['person'],
      doors: [],
      readOnly: true,
      run: () => ({ count: 'three' }) as unknown as { count: number },
    });
    const board = testBoard();
    expect((await board.refuse(liar, PERSON)).code).toBe('INTERNAL');
    const unchecked = await execute(liar, { ...board.session, checkOutput: false }, PERSON, {});
    expect(unchecked.value).toEqual({ count: 'three' });
  });

  it('sees a ticket file an operation writes as it is, and writes it once', async () => {
    const board = testBoard();
    const id = await board.create('Email links');
    const put = await board.ticket(id);
    const write = (title: string, record: boolean) =>
      defineOperation({
        name: 'test.put_back',
        title: 'Put a file back',
        description: 'Writes a ticket file as it is, as undo does.',
        input: nothing,
        output: z.object({ title: z.string() }),
        callers: ['person'],
        doors: [],
        readOnly: false,
        run(tx) {
          const tag = tx.board.tags.get(ticketPath(id)) ?? null;
          tx.writeFile(ticketPath(id), serializeTicket({ ...put, title }), tag);
          const seen = tx.ticket(id);
          if (record) tx.saveTicket({ ...seen, priority: 'p0' });
          tx.emit('updated', { ticket: id, data: { fields: ['title'] } });
          return { title: seen.title };
        },
      });

    expect((await board.run(write('Magic links', false), PERSON)).value.title).toBe('Magic links');
    expect(await board.ticket(id)).toMatchObject({ title: 'Magic links', updated: put.updated });

    const recorded = await board.run(write('Sign-in links', true), PERSON);
    expect(recorded.value.title).toBe('Sign-in links');
    expect(await board.ticket(id)).toMatchObject({ title: 'Sign-in links', priority: 'p0' });
    // A file the operation leaves unreadable is gone as far as the operation can see.
    const broken = defineOperation({
      name: 'test.break',
      title: 'Break a file',
      description: 'Writes a ticket file that does not read.',
      input: nothing,
      output: z.object({ found: z.boolean() }),
      callers: ['person'],
      doors: [],
      readOnly: false,
      run(tx) {
        tx.writeFile(
          ticketPath(id),
          '---\nid: GEN-9\n---\n',
          tx.board.tags.get(ticketPath(id)) ?? null,
        );
        tx.emit('updated', { ticket: id, data: { fields: ['id'] } });
        return { found: tx.liveTickets().has(id) };
      },
    });
    expect((await board.run(broken, PERSON)).value.found).toBe(false);
  });

  it('puts the events of an operation that read the log after all of it', async () => {
    // Another machine's clock ran an hour ahead. An undo here still happens after what it read.
    const board = testBoard();
    const id = await board.create('Email links');
    const log = logPathFor('2026-11-16T09:00:00Z');
    const ahead = fixedEnv({ start: '2026-11-16T10:30:00Z', seed: 7 });
    const later = makeEvent(ahead, 'bharat', 'commented', { ticket: id, data: { text: 'Soon.' } });
    const text = board.storage.snapshot()[log] as string;
    await board.storage.commit(
      [{ type: 'write', path: log, content: `${text}${serializeEvent(later)}\n` }],
      'a comment from a clock ahead',
    );

    await board.run(activityUndo, PERSON, {});
    const events = await board.events();
    expect(events.map((event) => event.kind)).toEqual(['created', 'commented', 'undone']);
    // It keeps this machine's time: only its place in the order moves.
    expect(String(events.at(-1)?.ts) < later.ts).toBe(true);
  });
});

/** Wraps a storage so its next `failures` commits lose a race. */
function racing(inner: Storage, failures: number) {
  let left = failures;
  const storage: Storage = {
    ...inner,
    async commit(changes, message, expected) {
      if (left > 0) {
        left -= 1;
        throw fail('CONFLICT', 'Someone else committed first.', 'Retry.');
      }
      return inner.commit(changes, message, expected);
    },
  };
  return storage;
}

describe('lost races', () => {
  it('reads the board again and retries, waiting a little longer each time', async () => {
    const board = testBoard();
    const session = { ...board.session, storage: racing(board.storage, 2) };
    const result = await execute(ticketCreate, session, PERSON, { title: 'Retry me' });
    expect(result.changed).toBe(true);
    expect(board.sleeps).toHaveLength(2);
    expect(board.sleeps[0]).toBeGreaterThanOrEqual(20);
    expect(board.sleeps[1]).toBeGreaterThanOrEqual(40);
    expect(board.storage.messages).toHaveLength(1);
  });

  it(`gives up with CONFLICT after ${MAX_ATTEMPTS} attempts`, async () => {
    const board = testBoard();
    const session = { ...board.session, storage: racing(board.storage, MAX_ATTEMPTS) };
    const error = await execute(ticketCreate, session, PERSON, { title: 'Never lands' }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ code: 'CONFLICT' });
    expect(board.sleeps).toHaveLength(MAX_ATTEMPTS - 1);
    expect(board.storage.messages).toEqual([]);
  });

  it('does not retry anything but a lost race', async () => {
    const board = testBoard();
    const broken: Storage = {
      ...board.storage,
      commit: async () => {
        throw fail('STORAGE_ERROR', 'The disk is full.', 'Free some space.');
      },
    };
    const error = await execute(ticketCreate, { ...board.session, storage: broken }, PERSON, {
      title: 'Full disk',
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'STORAGE_ERROR' });
    expect(board.sleeps).toEqual([]);
  });
});

describe('creating a board', () => {
  it('writes the settings and the git files, and logs it', async () => {
    const storage = memoryStorage();
    const session = { storage, env: testBoard().env, checkOutput: true };
    const result = await execute(projectInit, session, PERSON, {
      key: 'gen',
      name: 'Genesis',
      people: ['sherwin', 'bharat', 'sherwin'],
    });
    expect(result.value.config.key).toBe('GEN');
    expect(result.value.config.people).toEqual(['sherwin', 'bharat']);
    const files = storage.snapshot();
    expect(Object.keys(files).sort()).toEqual([
      '.gitattributes',
      '.gitignore',
      expect.stringMatching(/^activity\/2026-11\.jsonl$/),
      'config.json',
    ]);
    expect(files['.gitattributes']).toBe('activity/*.jsonl merge=union\n');
    expect(storage.messages).toEqual(['clara: board created (sherwin)']);
  });

  it('keeps the checks it is given, and refuses two with the same name', async () => {
    const session = { storage: memoryStorage(), env: testBoard().env };
    const checks = [
      { name: 'lint', run: 'npm run lint' },
      { name: 'test', run: 'npm test', timeout_s: 120 },
    ];
    const result = await execute(projectInit, session, PERSON, { key: 'GEN', name: 'G', checks });
    expect(result.value.config.checks).toEqual([
      { name: 'lint', run: 'npm run lint', timeout_s: 600 },
      { name: 'test', run: 'npm test', timeout_s: 120 },
    ]);

    const twice = await execute(
      projectInit,
      { storage: memoryStorage(), env: testBoard().env },
      PERSON,
      { key: 'GEN', name: 'G', checks: [checks[0], { name: 'lint', run: 'eslint .' }] },
    ).catch((caught: unknown) => caught);
    expect(twice).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('refuses to make a second board over the first', async () => {
    const board = testBoard();
    const error = await board.refuse(projectInit, PERSON, { key: 'GEN', name: 'Again' });
    expect(error.code).toBe('BOARD_EXISTS');
  });

  it('refuses a key that cannot prefix ticket ids', async () => {
    const session = { storage: memoryStorage(), env: testBoard().env };
    for (const key of ['G', '1GEN', 'GEN-X', 'TOOLONGKEY']) {
      const error = await execute(projectInit, session, PERSON, { key, name: 'Genesis' }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({ code: 'INVALID_INPUT' });
    }
  });
});

describe('undo records', () => {
  it('keeps one per change a person makes on this machine', async () => {
    const board = testBoard();
    await board.create('One');
    await board.create('Two');
    expect(await board.local.keys(UNDO_PREFIX)).toHaveLength(2);
  });

  it('keeps none for agents, for no-ops, or without a machine-local store', async () => {
    const board = testBoard();
    const id = await board.create('Claim me');
    await board.run(ticketClaim, AGENT, { id });
    await board.run(ticketUpdate, PERSON, { id, title: 'Claim me' });
    expect(await board.local.keys(UNDO_PREFIX)).toHaveLength(1);

    const local = memoryLocalStore();
    const elsewhere = { ...board.session, local: undefined };
    await execute(ticketCreate, elsewhere, PERSON, { title: 'No undo here' });
    expect(await local.keys(UNDO_PREFIX)).toEqual([]);
  });

  it(`keeps only the last ${UNDO_LIMIT}`, async () => {
    const board = testBoard();
    for (let i = 0; i < UNDO_LIMIT + 3; i++) await board.create(`Ticket ${i}`);
    const keys = await board.local.keys(UNDO_PREFIX);
    expect(keys).toHaveLength(UNDO_LIMIT);
    const newest = JSON.parse((await board.local.get(keys.at(-1) as string)) ?? '{}');
    expect(newest.files[0].path).toBe(`tickets/GEN-${UNDO_LIMIT + 3}.md`);
  });

  it('records the files as they were before and after', async () => {
    const board = testBoard();
    const id = await board.create('Before');
    const before = board.storage.snapshot()[`tickets/${id}.md`];
    await board.run(ticketUpdate, PERSON, { id, title: 'After' });
    const keys = await board.local.keys(UNDO_PREFIX);
    const record = JSON.parse((await board.local.get(keys.at(-1) as string)) ?? '{}');
    expect(record).toMatchObject({ op: 'ticket.update', actor: PERSON });
    expect(record.files).toEqual([
      { path: `tickets/${id}.md`, before, after: board.storage.snapshot()[`tickets/${id}.md`] },
    ]);
  });
});

// Regression (M1 review): an operation that did not read the log stamped its events with its
// own clock alone. After merging work from a laptop whose clock ran an hour fast, a move made
// later in real time sorted before the merged one, and replay disagreed with the file.
describe('event order across machines', () => {
  it('puts a write after the newest event even when that came from a clock running ahead', async () => {
    const base = testBoard();
    const id = await base.create('Send sign-in links by email');
    const ahead = testBoard(
      {},
      { files: base.storage.snapshot(), env: fixedEnv({ start: '2026-11-16T10:10:00Z' }) },
    );
    await ahead.run(ticketClaim, PERSON, { id });
    const fast = (await ahead.events()).at(-1);

    const main = testBoard(
      {},
      {
        files: ahead.storage.snapshot(),
        env: fixedEnv({ start: '2026-11-16T09:30:00Z', seed: 9 }),
      },
    );
    const moved = await main.run(ticketUpdate, PERSON, { id, title: 'Send sign-in links' });
    const mine = moved.events.at(-1);
    expect(fast?.kind).toBe('claimed');
    expect(mine && fast && mine.id > fast.id).toBe(true);
    expect(mine?.ts).toBe('2026-11-16T09:30:00Z');
  });

  it('reads only the month it writes to and the newest month, not the whole log', async () => {
    const board = testBoard();
    const id = await board.create('Expire links after fifteen minutes');
    const old = makeEvent(fixedEnv({ start: '2026-09-01T09:00:00Z' }), PERSON, 'commented', {
      ticket: id,
    });
    await board.storage.commit(
      [{ type: 'write', path: logPathFor(old.ts), content: `${serializeEvent(old)}\n` }],
      'old',
    );
    const reads: string[] = [];
    const storage: Storage = {
      ...board.storage,
      read: (path) => {
        reads.push(path);
        return board.storage.read(path);
      },
    };
    await execute(ticketUpdate, { ...board.session, storage }, PERSON, {
      id,
      title: 'Expire links',
    });
    expect(reads.filter((path) => path.startsWith('activity/'))).toEqual([
      logPathFor('2026-11-16T09:00:00Z'),
    ]);
  });
});
