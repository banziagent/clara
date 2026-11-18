/**
 * The live board's own bookkeeping, which the server tests reach only on the happy path: a
 * page that goes away, a server that stops with pages open, a change that lands while the
 * board is being read, a storage that cannot be watched, a bug while reading, and the
 * comment that keeps an idle connection open.
 */
import { describe, expect, it } from 'vitest';
import { serializeEvent } from '../../../library/format/events.js';
import { activityUndo } from '../../../library/ops/activity.js';
import type { Session } from '../../../library/ops/engine.js';
import { ticketCreate } from '../../../library/ops/tickets.js';
import { ticketMove } from '../../../library/ops/workflow.js';
import type { Storage } from '../../../library/storage/types.js';
import { type LiveBoard, liveBoard } from '../../../server/live.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';
import { eventReader } from '../../helpers/server.js';

const EVENTS = 'http://127.0.0.1:4545/api/events';

function open(live: LiveBoard, page?: AbortController): Response {
  return live.stream(new Request(EVENTS, page === undefined ? {} : { signal: page.signal }));
}

/** The board's storage as one that cannot be watched, so only a poll or a refresh reads it. */
function unwatched(board: TestBoard, change: Partial<Storage> = {}): Session {
  const { watch: _cannot, ...storage } = board.storage;
  return { ...board.session, storage: { ...storage, ...change } };
}

/** Patches and wholes from the stream until one carries the ticket, or none arrives in time. */
async function until(events: ReturnType<typeof eventReader>, id: string): Promise<void> {
  for (;;) {
    const { data } = await events.next();
    const tickets = (data as { tickets?: { id: string }[] }).tickets ?? [];
    if (tickets.some((card) => card.id === id)) return;
  }
}

describe('the live board', () => {
  it('ends the stream of a page that goes away, and stops following when none is left', async () => {
    const board = testBoard();
    await board.create('Store sign-in tokens');
    const live = liveBoard({ session: board.session, actor: PERSON });
    const page = new AbortController();
    const events = eventReader(open(live, page));
    expect((await events.next()).event).toBe('board');
    expect(live.followers).toBe(1);

    page.abort();
    expect(live.followers).toBe(0);
    await expect(events.next()).rejects.toThrow('The stream ended.');
    // Nothing follows the board now, so a change sends nothing anywhere and breaks nothing.
    await board.run(ticketCreate, AGENT, { title: 'Send sign-in links' });
    expect(live.followers).toBe(0);
  });

  it('ends a stream after its time, asking the page to connect again', async () => {
    const board = testBoard();
    await board.create('Store sign-in tokens');
    const live = liveBoard({ session: board.session, actor: PERSON, streamMs: 20 });
    const events = eventReader(open(live));
    expect((await events.next()).event).toBe('board');
    expect(await events.next()).toEqual({ event: 'again', data: {} });
    await expect(events.next()).rejects.toThrow('The stream ended.');
    expect(live.followers).toBe(0);
  });

  it('never follows for a page that went away before the board was first read', async () => {
    const board = testBoard();
    const live = liveBoard({ session: board.session, actor: PERSON });
    const page = new AbortController();
    const response = open(live, page);
    page.abort();
    await live.refresh();
    expect(live.followers).toBe(0);
    await expect(eventReader(response).next()).rejects.toThrow('The stream ended.');
  });

  it('ends every page’s stream when it closes', async () => {
    const board = testBoard();
    const live = liveBoard({ session: board.session, actor: PERSON });
    const pages = [eventReader(open(live)), eventReader(open(live))];
    for (const events of pages) expect((await events.next()).event).toBe('board');
    expect(live.followers).toBe(2);

    live.close();
    expect(live.followers).toBe(0);
    for (const events of pages) await expect(events.next()).rejects.toThrow('The stream ended.');
  });

  it('reads the board again straight after a read that a change landed during', async () => {
    const board = testBoard();
    let hold: Promise<void> | undefined;
    let reading: () => void = () => {};
    const inRead = new Promise<void>((resolve) => {
      reading = resolve;
    });
    const session = unwatched(board, {
      // A read that has listed the files and not yet handed them back: what it returns is
      // the board from before the change.
      async list(prefix) {
        const waitFor = hold;
        hold = undefined;
        const files = await board.storage.list(prefix);
        if (waitFor !== undefined) {
          reading();
          await waitFor;
        }
        return files;
      },
    });
    const live = liveBoard({ session, actor: PERSON, pollMs: 60_000 });
    const events = eventReader(open(live));
    expect((await events.next()).event).toBe('board');

    let release: () => void = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const first = live.refresh();
    await inRead;
    // The read is under way; a change lands, and the server is told while it reads.
    const made = await board.run(ticketCreate, AGENT, { title: 'Send sign-in links' });
    const asked = live.refresh();
    expect(asked).toBe(first);
    release();
    await first;
    await until(events, made.value.ticket.id);
    live.close();
  });

  it('looks at the version on a timer when the storage cannot be watched', async () => {
    const board = testBoard();
    const live = liveBoard({ session: unwatched(board), actor: PERSON, pollMs: 10 });
    const events = eventReader(open(live));
    expect((await events.next()).event).toBe('board');
    const made = await board.run(ticketCreate, AGENT, { title: 'Send sign-in links' });
    const patch = await events.next();
    expect(patch.event).toBe('patch');
    expect(patch.data).toMatchObject({ tickets: [{ id: made.value.ticket.id }] });
    live.close();
  });

  it('sends an event pulled from another machine, though one made here is newer', async () => {
    // Regression: only events newer than the newest one sent were sent, so a comment made
    // earlier somewhere else and pulled in later never reached the page.
    const board = testBoard();
    const first = await board.create('Store sign-in tokens');
    const live = liveBoard({ session: unwatched(board), actor: PERSON, pollMs: 10 });
    const events = eventReader(open(live));
    expect((await events.next()).event).toBe('board');
    const second = await board.run(ticketCreate, AGENT, { title: 'Send sign-in links' });
    expect((await events.next()).data).toMatchObject({ events: [{ kind: 'created' }] });

    const made = (await board.events()).at(-1);
    const [log] = (await board.storage.list('activity')).map((entry) => entry.path);
    const text = (await board.storage.read(log as string))?.content as string;
    // A ULID older than the newest event: the same time, the smallest randomness.
    const pulled = {
      v: 1 as const,
      id: `${made?.id.slice(0, 10)}${'0'.repeat(16)}`,
      ts: made?.ts as string,
      actor: 'bharat',
      kind: 'commented' as const,
      ticket: first,
      data: { text: 'Written on the train.' },
    };
    expect(pulled.id < (made?.id as string)).toBe(true);
    await board.storage.commit(
      [{ type: 'write', path: log as string, content: `${text}${serializeEvent(pulled)}\n` }],
      'pull',
    );
    const patch = await events.next();
    expect(patch.data).toMatchObject({ events: [{ id: pulled.id, kind: 'commented' }] });
    expect(second.value.ticket.id).not.toBe(first);
    live.close();
  });

  it('never sends an older event again when an undo brings it back into view', async () => {
    const board = testBoard();
    const epic = await board.create('Sign-in', { type: 'epic' });
    const links = await board.create('Email links', { epic });
    const live = liveBoard({
      session: unwatched(board),
      actor: PERSON,
      pollMs: 10,
      eventWindow: 2,
    });
    const events = eventReader(open(live));
    expect((await events.next()).event).toBe('board');
    // Finishing the epic's last ticket is one change with two events: the ticket and the epic.
    const done = await board.run(ticketMove, PERSON, { id: links, to: 'done' });
    expect(done.events).toHaveLength(2);
    expect((await events.next()).data).toMatchObject({ events: [{}, {}] });
    await board.run(activityUndo, PERSON, { change: done.events[0]?.id as string });
    // The undo hides two events and adds one, so what is read reaches back to a creation
    // that was there before the page connected.
    const patch = (await events.next()).data as { events: { kind: string }[] };
    expect(patch.events.map((event) => event.kind)).toEqual(['undone']);
    live.close();
  });

  it('tells whoever runs it of a bug while reading, and the page only that something broke', async () => {
    const board = testBoard();
    const bugs: unknown[] = [];
    const broken = new TypeError('cannot read the files');
    const session = unwatched(board, {
      list: () => Promise.reject(broken),
    });
    const live = liveBoard({ session, actor: PERSON, onBug: (error) => bugs.push(error) });
    const events = eventReader(open(live));
    const problem = await events.next();
    expect(problem.event).toBe('problem');
    expect(problem.data).toEqual({
      code: 'INTERNAL',
      message: 'Clara hit a bug reading the board.',
      hint: 'The terminal running `clara serve` shows what went wrong. Please report it.',
    });
    expect(JSON.stringify(problem.data)).not.toContain('cannot read the files');
    expect(bugs).toEqual([broken]);
    live.close();
  });

  it('sends an idle page a comment now and then, so nothing between drops it', async () => {
    const board = testBoard();
    const live = liveBoard({ session: board.session, actor: PERSON, heartbeatMs: 10 });
    const reader = (open(live).body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes(': still here\n\n')) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('The stream ended.');
      text += decoder.decode(chunk.value, { stream: true });
    }
    expect(text.startsWith('event: board\n')).toBe(true);
    live.close();
  });
});
