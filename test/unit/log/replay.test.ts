import { describe, expect, it } from 'vitest';
import { concerns } from '../../../library/log/log.js';
import type { ReplayedTicket, TicketState } from '../../../library/log/replay.js';
import { compareWithReplay, eventsUntil, replay } from '../../../library/log/replay.js';
import type { Event } from '../../../library/model/types.js';

let counter = 0;

/** Events one second apart, in the order they are made. */
function event(kind: string, extra: Partial<Event> = {}): Event {
  counter += 1;
  const seconds = String(counter % 60).padStart(2, '0');
  const minutes = String(Math.floor(counter / 60) % 60).padStart(2, '0');
  return {
    v: 1,
    id: `01${String(counter).padStart(6, '0')}`,
    ts: `2026-11-16T09:${minutes}:${seconds}Z`,
    actor: 'sherwin',
    kind,
    ...extra,
  };
}

const on = (ticket: string, kind: string, data?: Record<string, unknown>): Event =>
  event(kind, data === undefined ? { ticket } : { ticket, data });

function state(events: Event[], id = 'GEN-1'): ReplayedTicket {
  return replay(events).get(id) as ReplayedTicket;
}

describe('replay', () => {
  it('starts a ticket from what its created event says', () => {
    const created = on('GEN-1', 'created', {
      title: 'Add email sign-in',
      status: 'backlog',
      assignee: 'sherwin',
      sprint: 'S1',
      points: 3,
    });
    expect(state([created])).toEqual({
      id: 'GEN-1',
      status: 'backlog',
      assignee: 'sherwin',
      sprint: 'S1',
      points: 3,
      title: 'Add email sign-in',
      archived: false,
      created: created.ts,
      updated: created.ts,
    });
  });

  it('starts in todo when the created event names no status', () => {
    const ticket = state([on('GEN-1', 'created')]);
    expect(ticket.status).toBe('todo');
    expect(ticket).not.toHaveProperty('assignee');
    expect(ticket).not.toHaveProperty('sprint');
    expect(ticket).not.toHaveProperty('points');
  });

  it('names a ticket as the log last did', () => {
    const events = [
      on('GEN-1', 'created', { title: 'Add email sign-in' }),
      on('GEN-1', 'updated', { fields: ['title'], title: 'Sign in with an emailed link' }),
      on('GEN-1', 'updated', { fields: ['priority'] }),
      on('GEN-1', 'updated', { fields: ['title'], title: '' }),
    ];
    expect(state(events.slice(0, 1)).title).toBe('Add email sign-in');
    expect(state(events).title).toBe('Sign in with an emailed link');
  });

  it('follows a ticket through claim, review and approval', () => {
    const events = [
      on('GEN-1', 'created', { status: 'todo' }),
      on('GEN-1', 'claimed', { from: 'todo', to: 'in_progress', assignee: 'agent:claude' }),
      on('GEN-1', 'commented', { text: 'Half way.' }),
      on('GEN-1', 'completed', { from: 'in_progress', to: 'in_review' }),
      on('GEN-1', 'approved', { from: 'in_review', to: 'done' }),
    ];
    expect(state(events.slice(0, 2))).toMatchObject({
      status: 'in_progress',
      assignee: 'agent:claude',
    });
    expect(state(events.slice(0, 4)).status).toBe('in_review');
    const final = state(events);
    expect(final.status).toBe('done');
    expect(final.assignee).toBe('agent:claude');
    expect(final.updated).toBe((events[4] as Event).ts);
    expect(final.created).toBe((events[0] as Event).ts);
  });

  it('clears the assignee, the sprint and the estimate when an event says null', () => {
    const events = [
      on('GEN-1', 'created', { status: 'todo', assignee: 'sherwin', sprint: 'S1', points: 5 }),
      on('GEN-1', 'released', { assignee: null, was: 'sherwin' }),
      on('GEN-1', 'updated', { sprint: null, points: null }),
    ];
    const ticket = state(events);
    expect(ticket).not.toHaveProperty('assignee');
    expect(ticket).not.toHaveProperty('sprint');
    expect(ticket).not.toHaveProperty('points');
  });

  it('changes the sprint and the estimate', () => {
    const ticket = state([
      on('GEN-1', 'created', { status: 'todo' }),
      on('GEN-1', 'updated', { sprint: 'S2', points: 8 }),
    ]);
    expect(ticket.sprint).toBe('S2');
    expect(ticket.points).toBe(8);
  });

  it('ignores values that are not what the field holds', () => {
    const ticket = state([
      on('GEN-1', 'created', { status: 'nonsense', points: 'many' }),
      on('GEN-1', 'moved', { to: 'somewhere' }),
      on('GEN-1', 'assigned', { assignee: 42 }),
      on('GEN-1', 'updated', { points: Number.NaN }),
    ]);
    expect(ticket.status).toBe('todo');
    expect(ticket).not.toHaveProperty('assignee');
    expect(ticket).not.toHaveProperty('points');
  });

  it('tracks the archive', () => {
    const events = [
      on('GEN-1', 'created', { status: 'done' }),
      on('GEN-1', 'archived'),
      on('GEN-1', 'restored'),
    ];
    expect(state(events.slice(0, 2)).archived).toBe(true);
    expect(state(events).archived).toBe(false);
  });

  it('leaves out what an undo cancelled', () => {
    const created = on('GEN-1', 'created', { status: 'todo' });
    const moved = on('GEN-1', 'moved', { from: 'todo', to: 'in_progress' });
    const undone = event('undone', { data: { events: [moved.id], tickets: ['GEN-1'] } });
    const ticket = state([created, moved, undone]);
    expect(ticket.status).toBe('todo');
    // The ticket was last touched by Clara when it was created; the undo restored that file.
    expect(ticket.updated).toBe(created.ts);
  });

  it('forgets a ticket whose creation was undone', () => {
    const created = on('GEN-1', 'created', { status: 'todo' });
    const undone = event('undone', { data: { events: [created.id] } });
    expect(replay([created, undone]).size).toBe(0);
  });

  it('returns unfinished tickets to the pool when a sprint closes', () => {
    const events = [
      on('GEN-1', 'created', { status: 'done', sprint: 'S1' }),
      on('GEN-2', 'created', { status: 'todo', sprint: 'S1' }),
      on('GEN-3', 'created', { status: 'todo', sprint: 'S2' }),
      event('sprint_closed', {
        data: { sprint: 'S1', done: ['GEN-1'], returned: ['GEN-2', 'GEN-3', 'GEN-9', 4] },
      }),
    ];
    const tickets = replay(events);
    expect(tickets.get('GEN-1')?.sprint).toBe('S1');
    expect(tickets.get('GEN-2')).not.toHaveProperty('sprint');
    expect(tickets.get('GEN-2')?.updated).toBe((events[3] as Event).ts);
    // GEN-3 is named by mistake: it was never in S1, so it stays where it is.
    expect(tickets.get('GEN-3')?.sprint).toBe('S2');
  });

  it('carries unfinished tickets into the next sprint when the close says so', () => {
    const tickets = replay([
      on('GEN-2', 'created', { status: 'todo', sprint: 'S1' }),
      event('sprint_closed', { data: { sprint: 'S1', returned: ['GEN-2'], into: 'S2' } }),
    ]);
    expect(tickets.get('GEN-2')?.sprint).toBe('S2');
  });

  it('copes with a sprint close that names no tickets', () => {
    const tickets = replay([
      on('GEN-1', 'created', { status: 'todo', sprint: 'S1' }),
      event('sprint_closed', { data: { sprint: 'S1' } }),
      event('sprint_closed'),
    ]);
    expect(tickets.get('GEN-1')?.sprint).toBe('S1');
  });

  it('reads kinds it does not know by the same conventions', () => {
    const ticket = state([
      on('GEN-1', 'created', { status: 'todo' }),
      on('GEN-1', 'teleported', { to: 'blocked', assignee: 'bharat' }),
    ]);
    expect(ticket).toMatchObject({ status: 'blocked', assignee: 'bharat' });
  });

  it('skips events about tickets it never saw created, and events about no ticket', () => {
    const tickets = replay([
      on('GEN-7', 'moved', { to: 'done' }),
      event('config_changed', { data: { to: 'done' } }),
      on('GEN-1', 'created'),
    ]);
    expect([...tickets.keys()]).toEqual(['GEN-1']);
  });

  it('starts a renumbered ticket under its new id', () => {
    const tickets = replay([
      on('GEN-4', 'created', { status: 'todo' }),
      on('GEN-9', 'renumbered', { was: 'GEN-4', status: 'in_progress', assignee: 'bharat' }),
    ]);
    expect(tickets.get('GEN-9')).toMatchObject({ status: 'in_progress', assignee: 'bharat' });
  });

  it('moves a creation to the new id when a renumber names it', () => {
    const ours = on('GEN-2', 'created', { title: 'Password reset', status: 'backlog' });
    const theirs = on('GEN-2', 'created', { title: 'Email links', status: 'todo' });
    const renumbered = on('GEN-3', 'renumbered', {
      from: 'GEN-2',
      event: theirs.id,
      status: 'todo',
    });
    const tickets = replay([ours, theirs, on('GEN-2', 'moved', { to: 'todo' }), renumbered]);
    expect(tickets.get('GEN-2')).toMatchObject({ status: 'todo', created: ours.ts });
    expect(tickets.get('GEN-3')).toMatchObject({ status: 'todo', created: renumbered.ts });
    // Without the renumber, the later creation would have started GEN-2 over.
    expect(replay([ours, theirs]).get('GEN-2')?.created).toBe(theirs.ts);
  });

  it('sets what a repair records, and starts a ticket the log had lost', () => {
    const created = on('GEN-1', 'created', { status: 'todo', assignee: 'sherwin' });
    const repaired = on('GEN-1', 'repaired', {
      fix: 'replay',
      to: 'done',
      assignee: null,
      sprint: 'S2',
      archived: true,
    });
    const after = state([created, repaired]);
    expect(after).toMatchObject({ status: 'done', sprint: 'S2', archived: true });
    expect(after.assignee).toBeUndefined();
    const found = on('GEN-5', 'repaired', { to: 'in_progress', assignee: 'agent:claude' });
    expect(state([found], 'GEN-5')).toMatchObject({
      status: 'in_progress',
      assignee: 'agent:claude',
      archived: false,
    });
  });

  it('forgets a ticket a repair records as removed', () => {
    const tickets = replay([
      on('GEN-1', 'created', {}),
      on('GEN-1', 'repaired', { fix: 'replay', removed: true }),
    ]);
    expect(tickets.has('GEN-1')).toBe(false);
  });
});

describe('eventsUntil', () => {
  it('keeps the events up to and including the moment', () => {
    const events = [
      event('created', { ts: '2026-11-16T09:00:00Z', ticket: 'GEN-1' }),
      event('moved', { ts: '2026-11-17T09:00:00Z', ticket: 'GEN-1', data: { to: 'done' } }),
      event('moved', { ts: '2026-11-18T09:00:00Z', ticket: 'GEN-1', data: { to: 'todo' } }),
    ];
    expect(eventsUntil(events, '2026-11-17T09:00:00Z')).toEqual(events.slice(0, 2));
    expect(eventsUntil(events, '2026-11-15T00:00:00Z')).toEqual([]);
    expect(replay(eventsUntil(events, '2026-11-17T23:59:59Z')).get('GEN-1')?.status).toBe('done');
  });
});

describe('lines written before each key in data had one meaning (CLA-6)', () => {
  /** The same history twice: as Clara wrote it before, and as it writes it now. */
  function history(old: boolean): Event[] {
    counter = 1000;
    const created = on('GEN-1', 'created', { title: 'Sign-in', status: 'todo', points: 3 });
    return [
      on('GEN-0', 'created', { title: 'Accounts', type: 'epic', status: 'todo' }),
      created,
      on(
        'GEN-1',
        'checkpointed',
        old ? { done: [1], undone: [2] } : { ticked: [1], unticked: [2] },
      ),
      event('config_changed', {
        data: old
          ? { key: 'review.mode', from: 'human', to: 'done' }
          : { setting: 'review.mode', old_value: 'human', new_value: 'done' },
      }),
      event('migrated', {
        data: old
          ? { from: 1, to: 1, steps: [], files: 2 }
          : {
              from_version: 1,
              to_version: 1,
              steps: [],
              files: ['config.json', 'tickets/GEN-1.md'],
            },
      }),
      event('sprint_started', {
        data: old
          ? { sprint: 'S1', tickets: ['GEN-1'], points: 3 }
          : { sprint: 'S1', tickets: ['GEN-1'], total_points: 3 },
      }),
      on('GEN-0', 'moved', {
        from: 'todo',
        to: 'in_progress',
        ...(old ? { reason: 'epic' } : { via: 'epic' }),
      }),
      event('repaired', {
        data: old ? { fix: 'ranks', tickets: 1 } : { fix: 'ranks', tickets: ['GEN-1'] },
      }),
      event('repaired', {
        data: old
          ? { fix: 'log', path: 'activity/2026-11.jsonl', events: 4 }
          : { fix: 'log', path: 'activity/2026-11.jsonl', event_count: 4 },
      }),
      on('GEN-2', 'renumbered', {
        ...(old ? { from: 'GEN-1' } : { old_id: 'GEN-1' }),
        title: 'Sign-in',
        status: 'todo',
        points: 3,
        event: created.id,
      }),
      on('GEN-1', 'created', { title: 'Sessions', status: 'backlog' }),
    ];
  }

  it('replays to the same board as the lines written now', () => {
    const before = replay(history(true));
    expect(before).toEqual(replay(history(false)));
    expect(before.get('GEN-0')?.status).toBe('in_progress');
    expect(before.get('GEN-2')).toMatchObject({ status: 'todo', points: 3 });
    expect(before.get('GEN-1')).toMatchObject({ status: 'backlog' });
    // Neither a config value nor a format version is ever taken for a status.
    expect([...before.values()].map((ticket) => ticket.status)).not.toContain('done');
  });

  it('puts each event on the same timelines, apart from the ranks it now names', () => {
    const timeline = (events: Event[], ticket: string) =>
      events.filter((event) => concerns(event, ticket)).map((event) => event.kind);
    for (const ticket of ['GEN-0', 'GEN-2']) {
      expect(timeline(history(true), ticket)).toEqual(timeline(history(false), ticket));
    }
    const now = timeline(history(false), 'GEN-1');
    expect(now.filter((kind) => kind !== 'repaired')).toEqual(timeline(history(true), 'GEN-1'));
    expect(now).toContain('repaired');
  });
});

describe('compareWithReplay', () => {
  const replayed = replay([
    on('GEN-1', 'created', { status: 'todo', assignee: 'sherwin', sprint: 'S1' }),
    on('GEN-2', 'created', { status: 'in_progress' }),
    on('GEN-3', 'created', { status: 'done' }),
    on('GEN-3', 'archived'),
  ]);
  const files: TicketState[] = [
    { id: 'GEN-1', status: 'todo', assignee: 'sherwin', sprint: 'S1', archived: false },
    { id: 'GEN-2', status: 'in_progress', archived: false },
    { id: 'GEN-3', status: 'done', archived: true },
  ];

  it('finds nothing when the files and the log agree', () => {
    expect(compareWithReplay(files, replayed)).toEqual([]);
  });

  it('reports each field that differs, with both sides', () => {
    const edited: TicketState[] = [
      { id: 'GEN-1', status: 'done', assignee: 'bharat', archived: false },
      {
        id: 'GEN-2',
        status: 'in_progress',
        assignee: 'agent:claude',
        sprint: 'S2',
        archived: true,
      },
      files[2] as TicketState,
    ];
    expect(compareWithReplay(edited, replayed)).toEqual([
      { ticket: 'GEN-1', field: 'status', file: 'done', log: 'todo' },
      { ticket: 'GEN-1', field: 'assignee', file: 'bharat', log: 'sherwin' },
      { ticket: 'GEN-1', field: 'sprint', log: 'S1' },
      { ticket: 'GEN-2', field: 'assignee', file: 'agent:claude' },
      { ticket: 'GEN-2', field: 'sprint', file: 'S2' },
      { ticket: 'GEN-2', field: 'archived', file: 'true', log: 'false' },
    ]);
  });

  it('reports an estimate changed, set or cleared behind the log (CLA-5)', () => {
    const logged = replay([
      on('GEN-1', 'created', { status: 'todo', points: 3 }),
      on('GEN-2', 'created', { status: 'todo' }),
      on('GEN-3', 'created', { status: 'todo', points: 2 }),
      on('GEN-3', 'updated', { points: 5 }),
    ]);
    const state = (id: string, points?: number): TicketState =>
      points === undefined
        ? { id, status: 'todo', archived: false }
        : { id, status: 'todo', points, archived: false };
    expect(
      compareWithReplay([state('GEN-1', 3), state('GEN-2'), state('GEN-3', 5)], logged),
    ).toEqual([]);
    expect(
      compareWithReplay([state('GEN-1', 8), state('GEN-2', 1), state('GEN-3')], logged),
    ).toEqual([
      { ticket: 'GEN-1', field: 'points', file: '8', log: '3' },
      { ticket: 'GEN-2', field: 'points', file: '1' },
      { ticket: 'GEN-3', field: 'points', log: '5' },
    ]);
  });

  it('reports a file the log never created and a ticket whose file is gone', () => {
    const current: TicketState[] = [
      { id: 'GEN-9', status: 'todo', archived: false },
      files[1] as TicketState,
      files[2] as TicketState,
    ];
    expect(compareWithReplay(current, replayed)).toEqual([
      { ticket: 'GEN-1', field: 'missing_on_disk' },
      { ticket: 'GEN-9', field: 'missing_in_log' },
    ]);
  });
});
