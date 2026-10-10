import { describe, expect, it } from 'vitest';
import { fixedEnv } from '../../../library/env.js';
import { serializeEvent } from '../../../library/format/events.js';
import type { LogCache } from '../../../library/log/log.js';
import {
  cancelledBy,
  cancelledIds,
  concerns,
  effectiveEvents,
  highestAllocated,
  loadLog,
  makeEvent,
  movedCreations,
} from '../../../library/log/log.js';
import type { Event } from '../../../library/model/types.js';
import { memoryStorage } from '../../../library/storage/memory.js';
import type { Storage } from '../../../library/storage/types.js';

function event(id: string, kind: string, extra: Partial<Event> = {}): Event {
  return { v: 1, id, ts: '2026-11-16T09:00:00Z', actor: 'sherwin', kind, ...extra };
}

function lines(...events: Event[]): string {
  return events.map((item) => `${serializeEvent(item)}\n`).join('');
}

/** Counts reads, to prove what the cache saves. */
function counting(storage: Storage): { storage: Storage; reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    storage: {
      ...storage,
      read(path) {
        reads.push(path);
        return storage.read(path);
      },
    },
  };
}

describe('makeEvent', () => {
  it('stamps the event with the clock and a fresh id', () => {
    const env = fixedEnv();
    const first = makeEvent(env, 'sherwin', 'created', { ticket: 'GEN-1', data: { to: 'todo' } });
    const second = makeEvent(env, 'agent:claude', 'claimed', { ticket: 'GEN-1' });
    expect(first).toEqual({
      v: 1,
      id: first.id,
      ts: '2026-11-16T09:00:00Z',
      actor: 'sherwin',
      kind: 'created',
      ticket: 'GEN-1',
      data: { to: 'todo' },
    });
    expect(first.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(second.id > first.id).toBe(true);
    expect(second.ts).toBe('2026-11-16T09:00:02Z');
  });

  it('leaves out the ticket and empty data', () => {
    const made = makeEvent(fixedEnv(), 'system', 'board_created', { data: {} });
    expect(Object.keys(made)).toEqual(['v', 'id', 'ts', 'actor', 'kind']);
  });

  it('uses the time it is given, so every event of one operation agrees', () => {
    const env = fixedEnv();
    const made = makeEvent(env, 'sherwin', 'moved', { ts: '2026-11-17T10:00:00Z' });
    expect(made.ts).toBe('2026-11-17T10:00:00Z');
  });
});

describe('undo', () => {
  const created = event('01JD3KQ800000000000000001A', 'created', { ticket: 'GEN-1' });
  const moved = event('01JD3KQ800000000000000001B', 'moved', {
    ticket: 'GEN-1',
    data: { to: 'in_progress' },
  });
  const undone = event('01JD3KQ800000000000000001C', 'undone', {
    data: { events: ['01JD3KQ800000000000000001B', 7, null] },
  });

  it('reads the ids an undone event cancels', () => {
    expect(cancelledBy(undone)).toEqual(['01JD3KQ800000000000000001B']);
    expect(cancelledBy(moved)).toEqual([]);
    expect(cancelledBy(event('01JD3KQ800000000000000001D', 'undone'))).toEqual([]);
    expect(
      cancelledBy(
        event('01JD3KQ800000000000000001E', 'undone', {
          data: { events: '01JD3KQ800000000000000001B' },
        }),
      ),
    ).toEqual([]);
    // Only an `undone` event cancels anything, whatever another event carries.
    expect(
      cancelledBy(
        event('01JD3KQ800000000000000001F', 'moved', {
          data: { events: ['01JD3KQ800000000000000001A'] },
        }),
      ),
    ).toEqual([]);
  });

  it('collects every cancelled id', () => {
    expect(cancelledIds([created, moved, undone])).toEqual(new Set(['01JD3KQ800000000000000001B']));
    expect(cancelledIds([created, moved])).toEqual(new Set());
  });

  it('drops cancelled events and keeps the undone event itself', () => {
    expect(effectiveEvents([created, moved, undone])).toEqual([created, undone]);
  });

  it('returns a copy when nothing was undone', () => {
    const all = [created, moved];
    const effective = effectiveEvents(all);
    expect(effective).toEqual(all);
    expect(effective).not.toBe(all);
  });
});

describe('concerns', () => {
  it('matches the ticket field', () => {
    expect(
      concerns(event('01JD3KQ800000000000000001A', 'moved', { ticket: 'GEN-1' }), 'GEN-1'),
    ).toBe(true);
    expect(
      concerns(event('01JD3KQ800000000000000001A', 'moved', { ticket: 'GEN-1' }), 'GEN-2'),
    ).toBe(false);
    expect(concerns(event('01JD3KQ800000000000000001A', 'config_changed'), 'GEN-1')).toBe(false);
  });

  it('matches tickets named in the data of an event about many tickets', () => {
    const closed = event('01JD3KQ800000000000000001A', 'sprint_closed', {
      data: { sprint: 'S1', done: ['GEN-1'], returned: ['GEN-2'] },
    });
    expect(concerns(closed, 'GEN-1')).toBe(true);
    expect(concerns(closed, 'GEN-2')).toBe(true);
    expect(concerns(closed, 'GEN-3')).toBe(false);
    expect(
      concerns(
        event('01JD3KQ800000000000000001B', 'undone', { data: { tickets: ['GEN-3'] } }),
        'GEN-3',
      ),
    ).toBe(true);
    expect(
      concerns(
        event('01JD3KQ800000000000000001C', 'undone', { data: { tickets: 'GEN-3' } }),
        'GEN-3',
      ),
    ).toBe(false);
  });
});

// Regression (CLA-43): after doctor renumbered a ticket, its creation stayed on the old number,
// so `clara log` showed two creations on one ticket and none on the other.
describe('movedCreations', () => {
  const made = (id: string, ticket: string) => event(id, 'created', { ticket });
  const renumbered = (id: string, ticket: string, from: string, creation?: string) =>
    event(id, 'renumbered', {
      ticket,
      data: { old_id: from, ...(creation === undefined ? {} : { event: creation }) },
    });

  it('gives each renumbered creation to the ticket it became', () => {
    const side = made('01JD3KQ800000000000000001A', 'GEN-2');
    const main = made('01JD3KQ800000000000000001B', 'GEN-2');
    const moved = renumbered('01JD3KQ800000000000000001C', 'GEN-3', 'GEN-2', main.id);
    const owners = movedCreations([side, main, moved]);
    expect(owners).toEqual(new Map([[main.id, 'GEN-3']]));
    expect([side, main, moved].filter((item) => concerns(item, 'GEN-2', owners))).toEqual([side]);
    expect([side, main, moved].filter((item) => concerns(item, 'GEN-3', owners))).toEqual([
      main,
      moved,
    ]);
    // Without the map, the creation stays where it was made.
    expect(concerns(main, 'GEN-2')).toBe(true);
  });

  it('follows a ticket renumbered again and again to its last number', () => {
    const first = made('01JD3KQ800000000000000001A', 'GEN-2');
    const once = renumbered('01JD3KQ800000000000000001B', 'GEN-3', 'GEN-2', first.id);
    const twice = renumbered('01JD3KQ800000000000000001C', 'GEN-4', 'GEN-3', once.id);
    const thrice = renumbered('01JD3KQ800000000000000001D', 'GEN-5', 'GEN-4', twice.id);
    const all = [first, once, twice, thrice];
    const owners = movedCreations(all);
    expect(owners).toEqual(
      new Map([
        [first.id, 'GEN-5'],
        [once.id, 'GEN-5'],
        [twice.id, 'GEN-5'],
      ]),
    );
    expect(all.filter((item) => concerns(item, 'GEN-5', owners))).toEqual(all);
    for (const before of ['GEN-2', 'GEN-3', 'GEN-4']) {
      expect(all.filter((item) => concerns(item, before, owners))).toEqual([]);
    }
  });

  it('reads only renumbered events that name a creation and a ticket, and survives a loop', () => {
    const noCreation = renumbered('01JD3KQ800000000000000001A', 'GEN-3', 'GEN-2');
    const noTicket = event('01JD3KQ800000000000000001B', 'renumbered', {
      data: { old_id: 'GEN-2', event: 'x' },
    });
    const otherKind = event('01JD3KQ800000000000000001C', 'moved', {
      ticket: 'GEN-3',
      data: { event: 'y' },
    });
    expect(movedCreations([noCreation, noTicket, otherKind])).toEqual(new Map());
    // Hand-edited events that replace each other: each is followed once, and the walk ends
    // with some owner for each; which one does not matter, only that it ends.
    const a = renumbered(
      '01JD3KQ800000000000000001D',
      'GEN-5',
      'GEN-4',
      '01JD3KQ800000000000000001E',
    );
    const b = renumbered('01JD3KQ800000000000000001E', 'GEN-6', 'GEN-5', a.id);
    const owners = movedCreations([a, b]);
    expect([...owners.keys()].sort()).toEqual([a.id, b.id]);
  });
});

describe('loadLog', () => {
  const october = event('01JD3KQ800000000000000001A', 'created', {
    ts: '2026-10-30T12:00:00Z',
    ticket: 'GEN-1',
  });
  const november = event('01JD3KQ800000000000000001B', 'moved', {
    ts: '2026-11-02T12:00:00Z',
    ticket: 'GEN-1',
  });
  const later = event('01JD3KQ800000000000000001C', 'commented', {
    ts: '2026-11-03T12:00:00Z',
    ticket: 'GEN-1',
  });

  it('reads every month, oldest first', async () => {
    const storage = memoryStorage({
      'activity/2026-11.jsonl': lines(later, november),
      'activity/2026-10.jsonl': lines(october),
    });
    const log = await loadLog(storage);
    expect(log.events.map((item) => item.id)).toEqual([
      '01JD3KQ800000000000000001A',
      '01JD3KQ800000000000000001B',
      '01JD3KQ800000000000000001C',
    ]);
    expect(log.problems).toEqual([]);
  });

  it('is empty on a board with no activity', async () => {
    expect(await loadLog(memoryStorage())).toEqual({ events: [], problems: [] });
  });

  it('drops a line a merge repeated', async () => {
    const storage = memoryStorage({
      'activity/2026-11.jsonl': lines(november, later, november),
    });
    expect((await loadLog(storage)).events.map((item) => item.id)).toEqual([
      '01JD3KQ800000000000000001B',
      '01JD3KQ800000000000000001C',
    ]);
  });

  it('reports a bad line with its file and keeps the rest', async () => {
    const storage = memoryStorage({
      'activity/2026-11.jsonl': `${serializeEvent(november)}\n{not json\n${serializeEvent(later)}\n`,
    });
    const log = await loadLog(storage);
    expect(log.events.map((item) => item.id)).toEqual([
      '01JD3KQ800000000000000001B',
      '01JD3KQ800000000000000001C',
    ]);
    expect(log.problems).toEqual([
      {
        path: 'activity/2026-11.jsonl',
        message: 'Line 2 is not valid JSON.',
        hint: 'Fix or delete that line. Every line of the log is one JSON object.',
      },
    ]);
  });

  it('ignores files in the folder that are not logs', async () => {
    const storage = memoryStorage({
      'activity/notes.txt': 'not a log',
      'activity/2026-11.jsonl.orig': 'left by a merge tool',
      'activity/2026-11.jsonl': lines(november),
    });
    const log = await loadLog(storage);
    expect(log.events).toHaveLength(1);
    expect(log.problems).toEqual([]);
  });

  it('reads only the files that changed since the last load', async () => {
    const memory = memoryStorage({
      'activity/2026-10.jsonl': lines(october),
      'activity/2026-11.jsonl': lines(november),
    });
    const { storage, reads } = counting(memory);
    const cache: LogCache = new Map();

    await loadLog(storage, cache);
    expect(reads).toEqual(['activity/2026-10.jsonl', 'activity/2026-11.jsonl']);

    reads.length = 0;
    await loadLog(storage, cache);
    expect(reads).toEqual([]);

    await memory.commit(
      [{ type: 'append', path: 'activity/2026-11.jsonl', content: lines(later) }],
      'more',
    );
    const log = await loadLog(storage, cache);
    expect(reads).toEqual(['activity/2026-11.jsonl']);
    expect(log.events.map((item) => item.id)).toEqual([
      '01JD3KQ800000000000000001A',
      '01JD3KQ800000000000000001B',
      '01JD3KQ800000000000000001C',
    ]);
  });

  it('forgets a file that is gone', async () => {
    const memory = memoryStorage({
      'activity/2026-10.jsonl': lines(october),
      'activity/2026-11.jsonl': lines(november),
    });
    const cache: LogCache = new Map();
    await loadLog(memory, cache);
    await memory.commit([{ type: 'delete', path: 'activity/2026-10.jsonl' }], 'prune');
    const log = await loadLog(memory, cache);
    expect(log.events.map((item) => item.id)).toEqual(['01JD3KQ800000000000000001B']);
    expect([...cache.keys()]).toEqual(['activity/2026-11.jsonl']);
  });

  it('survives a file that disappears between the listing and the read', async () => {
    const memory = memoryStorage({
      'activity/2026-10.jsonl': lines(october),
      'activity/2026-11.jsonl': lines(november),
    });
    const storage: Storage = {
      ...memory,
      read: (path) =>
        path === 'activity/2026-10.jsonl' ? Promise.resolve(null) : memory.read(path),
    };
    expect((await loadLog(storage)).events.map((item) => item.id)).toEqual([
      '01JD3KQ800000000000000001B',
    ]);
  });
});

describe('highestAllocated', () => {
  it('finds the highest ticket and sprint numbers ever used', () => {
    const events = [
      event('01JD3KQ800000000000000001A', 'created', { ticket: 'GEN-3' }),
      event('01JD3KQ800000000000000001B', 'created', { ticket: 'GEN-12' }),
      event('01JD3KQ800000000000000001C', 'created', { ticket: 'OTHER-90' }),
      event('01JD3KQ800000000000000001D', 'created'),
      event('01JD3KQ800000000000000001E', 'created', { ticket: 'not an id' }),
      event('01JD3KQ800000000000000001F', 'moved', { ticket: 'GEN-40' }),
      event('01JD3KQ800000000000000001G', 'sprint_created', { data: { sprint: 'S2' } }),
      event('01JD3KQ800000000000000001H', 'sprint_created', { data: { sprint: 'S7' } }),
      event('01JD3KQ800000000000000001J', 'sprint_created', { data: { sprint: 'sprint-9' } }),
      event('01JD3KQ800000000000000001K', 'sprint_created'),
    ];
    expect(highestAllocated(events, 'GEN')).toEqual({ ticket: 12, sprint: 7 });
    expect(highestAllocated([], 'GEN')).toEqual({ ticket: 0, sprint: 0 });
  });

  it('counts the numbers doctor renumbered tickets to', () => {
    const events = [
      event('01JD3KQ800000000000000001A', 'created', { ticket: 'GEN-2' }),
      event('01JD3KQ800000000000000001B', 'renumbered', {
        ticket: 'GEN-15',
        data: { from: 'GEN-2' },
      }),
    ];
    expect(highestAllocated(events, 'GEN').ticket).toBe(15);
  });

  it('counts a create that was undone, so its number is never used again', () => {
    const events = [
      event('01JD3KQ800000000000000001A', 'created', { ticket: 'GEN-1' }),
      event('01JD3KQ800000000000000001B', 'created', { ticket: 'GEN-2' }),
      event('01JD3KQ800000000000000001C', 'undone', {
        data: { events: ['01JD3KQ800000000000000001B'] },
      }),
    ];
    expect(highestAllocated(events, 'GEN').ticket).toBe(2);
  });
});
