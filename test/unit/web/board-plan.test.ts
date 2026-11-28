/** The board's arithmetic: lanes, what a drop sends, carrying by keyboard, moving the focus. */
import { describe, expect, it } from 'vitest';
import {
  carry,
  dropSteps,
  groupingOf,
  groupingsFor,
  lanesOf,
  neighbour,
  placeCarried,
  spotOf,
} from '../../../web/views/board/plan.js';
import { card } from './fakes.js';

const ids = (cards: readonly { id: string }[]) => cards.map((c) => c.id);

describe('lanesOf', () => {
  it('puts every card in one lane by status, in the order given', () => {
    const cards = [
      card('CLA-1', { status: 'todo' }),
      card('CLA-2', { status: 'done' }),
      card('CLA-3', { status: 'todo' }),
    ];
    const [lane, ...rest] = lanesOf(cards, 'none');
    expect(rest).toEqual([]);
    expect(lane?.title).toBe('All tickets');
    expect(ids(lane?.columns.todo ?? [])).toEqual(['CLA-1', 'CLA-3']);
    expect(ids(lane?.columns.done ?? [])).toEqual(['CLA-2']);
    expect(lane?.columns.blocked).toEqual([]);
    expect(lane?.count).toBe(3);
  });

  it('groups by epic in the epics’ order, titles the lanes, and leaves the epics out', () => {
    const cards = [
      card('CLA-9', { type: 'epic', title: 'Later' }),
      card('CLA-8', { type: 'epic', title: 'Sooner' }),
      card('CLA-1', { epic: 'CLA-8' }),
      card('CLA-2'),
      card('CLA-3', { epic: 'CLA-9' }),
    ];
    const lanes = lanesOf(cards, 'epic');
    expect(lanes.map((lane) => lane.title)).toEqual(['CLA-9 Later', 'CLA-8 Sooner', 'No epic']);
    expect(lanes.map((lane) => lane.value)).toEqual(['CLA-9', 'CLA-8', null]);
    expect(lanes.reduce((sum, lane) => sum + lane.count, 0)).toBe(3);
  });

  it('groups by holder, people before agents before nobody', () => {
    const cards = [
      card('CLA-1', { assignee: 'agent:claude' }),
      card('CLA-2'),
      card('CLA-3', { assignee: 'bharat' }),
      card('CLA-4', { assignee: 'ada' }),
    ];
    expect(lanesOf(cards, 'assignee').map((lane) => lane.title)).toEqual([
      'ada',
      'bharat',
      'claude',
      'Unassigned',
    ]);
  });

  it('keeps a lane for every priority, even an empty one, to drop into', () => {
    const lanes = lanesOf([card('CLA-1', { priority: 'p1' })], 'priority');
    expect(lanes.map((lane) => lane.value)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(lanes[1]?.count).toBe(1);
  });

  it('reads a grouping from the address, falling back to none', () => {
    expect(groupingOf('epic')).toBe('epic');
    expect(groupingOf('colour')).toBe('none');
    expect(groupingOf(undefined)).toBe('none');
  });
});

describe('dropSteps', () => {
  const a = card('CLA-1', { rank: 'h', status: 'todo' });
  const b = card('CLA-2', { rank: 'i', status: 'todo' });
  const c = card('CLA-3', { rank: 'j', status: 'in_progress' });

  it('moves to another column and places the card before its new neighbour', () => {
    const steps = dropSteps(a, { status: 'in_progress', lane: null, index: 0 }, 'none', [c]);
    expect(steps.map((step) => step.name)).toEqual(['ticket.move', 'ticket.rank']);
    expect(steps[0]?.input).toEqual({ id: 'CLA-1', to: 'in_progress' });
    expect(steps[1]?.input).toEqual({ id: 'CLA-1', before: 'CLA-3' });
    expect(String(steps[1]?.change.rank) < 'j').toBe(true);
  });

  it('places a card after the last one at the end of a column', () => {
    const steps = dropSteps(a, { status: 'in_progress', lane: null, index: 1 }, 'none', [c]);
    expect(steps[1]?.input).toEqual({ id: 'CLA-1', after: 'CLA-3' });
    expect(String(steps[1]?.change.rank) > 'j').toBe(true);
  });

  it('only moves, without a rank, into an empty column', () => {
    expect(
      dropSteps(a, { status: 'done', lane: null, index: 0 }, 'none', []).map((s) => s.name),
    ).toEqual(['ticket.move']);
  });

  it('reorders within a column, and does nothing when dropped back in place', () => {
    const column = [a, b];
    const down = dropSteps(a, { status: 'todo', lane: null, index: 1 }, 'none', column);
    expect(down).toEqual([
      expect.objectContaining({ name: 'ticket.rank', input: { id: 'CLA-1', after: 'CLA-2' } }),
    ]);
    expect(dropSteps(a, { status: 'todo', lane: null, index: 0 }, 'none', column)).toEqual([]);
    expect(dropSteps(b, { status: 'todo', lane: null, index: 1 }, 'none', column)).toEqual([]);
  });

  it('changes the holder, the priority or the epic when the card changes lane', () => {
    expect(dropSteps(a, { status: 'todo', lane: 'ada', index: 0 }, 'assignee', [])[0]).toEqual({
      name: 'ticket.assign',
      input: { id: 'CLA-1', assignee: 'ada' },
      change: { assignee: 'ada' },
    });
    const held = card('CLA-4', { assignee: 'ada' });
    expect(
      dropSteps(held, { status: 'todo', lane: null, index: 0 }, 'assignee', [])[0]?.input,
    ).toEqual({
      id: 'CLA-4',
      assignee: null,
    });
    expect(
      dropSteps(a, { status: 'todo', lane: 'p0', index: 0 }, 'priority', [])[0]?.input,
    ).toEqual({
      id: 'CLA-1',
      priority: 'p0',
    });
    const inEpic = card('CLA-5', { epic: 'CLA-9' });
    expect(
      dropSteps(inEpic, { status: 'todo', lane: null, index: 0 }, 'epic', [])[0]?.input,
    ).toEqual({
      id: 'CLA-5',
      epic: null,
    });
    // Ungrouped, the lane means nothing.
    expect(dropSteps(a, { status: 'todo', lane: 'ada', index: 0 }, 'none', [])).toEqual([]);
  });
});

describe('carry', () => {
  const lane = lanesOf(
    [
      card('CLA-1', { status: 'todo' }),
      card('CLA-2', { status: 'todo' }),
      card('CLA-3', { status: 'in_progress' }),
    ],
    'none',
  )[0];
  if (lane === undefined) throw new Error('no lane');

  it('goes along the columns, keeping its place where it can', () => {
    const at = { status: 'todo' as const, lane: null, index: 1 };
    expect(carry(at, 'right', lane, 'CLA-2')).toEqual({
      status: 'in_progress',
      lane: null,
      index: 1,
    });
    expect(carry(at, 'left', lane, 'CLA-2')).toEqual({ status: 'backlog', lane: null, index: 0 });
    expect(carry({ status: 'backlog', lane: null, index: 0 }, 'left', lane, 'CLA-2')).toEqual({
      status: 'backlog',
      lane: null,
      index: 0,
    });
    expect(carry({ status: 'done', lane: null, index: 0 }, 'right', lane, 'CLA-2').status).toBe(
      'done',
    );
  });

  it('goes up and down its column, stopping at the ends', () => {
    const top = { status: 'todo' as const, lane: null, index: 0 };
    expect(carry(top, 'up', lane, 'CLA-1').index).toBe(0);
    expect(carry(top, 'down', lane, 'CLA-1').index).toBe(1);
    expect(carry({ ...top, index: 1 }, 'down', lane, 'CLA-1').index).toBe(1);
  });
});

describe('neighbour', () => {
  const lanes = lanesOf(
    [
      card('CLA-1', { status: 'todo', priority: 'p0' }),
      card('CLA-2', { status: 'todo', priority: 'p0' }),
      card('CLA-3', { status: 'done', priority: 'p0' }),
      card('CLA-4', { status: 'todo', priority: 'p2' }),
    ],
    'priority',
  );

  it('moves down and up a column, then on to the same column in the next lane', () => {
    expect(neighbour(lanes, 'CLA-1', 'down')).toBe('CLA-2');
    expect(neighbour(lanes, 'CLA-2', 'down')).toBe('CLA-4');
    expect(neighbour(lanes, 'CLA-4', 'up')).toBe('CLA-2');
    expect(neighbour(lanes, 'CLA-1', 'up')).toBeUndefined();
  });

  it('moves across to the nearest column with cards, at the nearest place', () => {
    expect(neighbour(lanes, 'CLA-2', 'right')).toBe('CLA-3');
    expect(neighbour(lanes, 'CLA-3', 'left')).toBe('CLA-1');
    expect(neighbour(lanes, 'CLA-3', 'right')).toBeUndefined();
    expect(neighbour(lanes, 'CLA-404', 'down')).toBeUndefined();
  });
});

describe('spotOf and placeCarried', () => {
  const lanes = lanesOf(
    [
      card('CLA-1', { status: 'todo' }),
      card('CLA-2', { status: 'todo' }),
      card('CLA-3', { status: 'in_progress' }),
    ],
    'none',
  );

  it('finds where a card is, or nothing for one not shown', () => {
    expect(spotOf(lanes, 'CLA-2')).toEqual({ status: 'todo', lane: null, index: 1 });
    expect(spotOf(lanes, 'CLA-404')).toBeUndefined();
  });

  it('shows a carried card at its new spot without changing it', () => {
    const [moved] = placeCarried(lanes, 'CLA-1', { status: 'in_progress', lane: null, index: 1 });
    expect(ids(moved?.columns.todo ?? [])).toEqual(['CLA-2']);
    expect(ids(moved?.columns.in_progress ?? [])).toEqual(['CLA-3', 'CLA-1']);
    expect(moved?.columns.in_progress[1]?.status).toBe('todo');
    expect(moved?.count).toBe(3);
    const [far] = placeCarried(lanes, 'CLA-1', { status: 'done', lane: null, index: 9 });
    expect(ids(far?.columns.done ?? [])).toEqual(['CLA-1']);
    expect(placeCarried(lanes, 'CLA-404', { status: 'done', lane: null, index: 0 })).toEqual(lanes);
  });
});

describe('groupingsFor', () => {
  it('offers no lanes for cards that are alike, so the board shows no select', () => {
    expect(groupingsFor([card('CLA-1'), card('CLA-2')])).toEqual(['none']);
  });

  it('offers each grouping the cards differ in, and the one in use', () => {
    expect(
      groupingsFor([
        card('CLA-1', { type: 'epic' }),
        card('CLA-2', { assignee: 'ana', priority: 'p1' }),
        card('CLA-3'),
      ]),
    ).toEqual(['none', 'epic', 'assignee', 'priority']);
    expect(groupingsFor([card('CLA-1', { priority: 'p1' }), card('CLA-2')])).toEqual([
      'none',
      'priority',
    ]);
    expect(groupingsFor([card('CLA-1')], 'assignee')).toEqual(['none', 'assignee']);
  });
});
