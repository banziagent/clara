/**
 * The backlog's arithmetic: groups by sprint, the layout of a long list and the part of it on
 * screen, carrying by keyboard, where a drag lands, and what a drop or a bulk edit sends.
 */
import { describe, expect, it } from 'vitest';
import type { Card, Sprint } from '../../../web/client/types.js';
import {
  bulkSteps,
  carry,
  dropSteps,
  type Group,
  groupKey,
  groupsOf,
  layOut,
  placeCarried,
  pointsOf,
  rangeOf,
  type Sizes,
  spotOf,
  targetAt,
  windowOf,
} from '../../../web/views/backlog/plan.js';
import { card } from './fakes.js';

const ids = (cards: readonly { id: string }[]) => cards.map((c) => c.id);
const values = (groups: readonly Group[]) => groups.map((group) => group.value);

function sprint(id: string, status: Sprint['status'], extra: Partial<Sprint> = {}): Sprint {
  return { id, name: `Sprint ${id.slice(1)}`, status, created: '2026-11-01', body: '', ...extra };
}

const SIZES: Sizes = { head: 40, row: 30, foot: 20, gap: 10 };

describe('groupsOf', () => {
  it('orders the groups active, planned, closed with work left, then no sprint', () => {
    const sprints = [
      sprint('S4', 'planned'),
      sprint('S1', 'closed'),
      sprint('S2', 'closed'),
      sprint('S3', 'active'),
      sprint('S10', 'planned'),
    ];
    const cards = [card('CLA-1', { sprint: 'S2' }), card('CLA-2'), card('CLA-3', { sprint: 'S4' })];
    const groups = groupsOf(cards, sprints);
    // S1 is closed and holds nothing unfinished, so it has no group; S10 sorts after S4.
    expect(values(groups)).toEqual(['S3', 'S4', 'S10', 'S2', null]);
    expect(groups.map((group) => group.key)).toEqual([
      'group-S3',
      'group-S4',
      'group-S10',
      'group-S2',
      'group-none',
    ]);
    expect(groups[0]?.sprint?.name).toBe('Sprint 3');
    expect(groups.at(-1)?.sprint).toBeUndefined();
  });

  it('keeps the order given, and leaves out epics and finished work', () => {
    const cards = [
      card('CLA-5'),
      card('CLA-1', { type: 'epic' }),
      card('CLA-3', { status: 'done' }),
      card('CLA-2', { status: 'in_review' }),
      card('CLA-4', { status: 'blocked' }),
    ];
    const [none] = groupsOf(cards, []);
    expect(ids(none?.cards ?? [])).toEqual(['CLA-5', 'CLA-2', 'CLA-4']);
  });

  it('counts finished work in a sprint whatever the filter shows, once', () => {
    const sprints = [sprint('S1', 'active'), sprint('S2', 'closed')];
    const cards = [
      card('CLA-1', { sprint: 'S1', status: 'done' }),
      card('CLA-2', { sprint: 'S1', status: 'done' }),
      card('CLA-3', { sprint: 'S1' }),
      card('CLA-4', { sprint: 'S2', status: 'done' }),
      card('CLA-5', { sprint: 'S2' }),
      card('CLA-6', { sprint: 'S1', status: 'done', type: 'epic' }),
    ];
    const groups = groupsOf(cards, sprints, new Set(['CLA-5']));
    expect(groups.map((group) => [group.value, ids(group.cards), group.done])).toEqual([
      ['S1', [], 2],
      ['S2', ['CLA-5'], 1],
      [null, [], 0],
    ]);
  });

  it('gives a group to a sprint the board does not have, so its tickets still show', () => {
    const groups = groupsOf([card('CLA-1', { sprint: 'S9' })], []);
    expect(values(groups)).toEqual(['S9', null]);
    expect(groups[0]?.sprint).toBeUndefined();
  });

  it('adds up the points shown', () => {
    const [group] = groupsOf(
      [card('CLA-1', { points: 3 }), card('CLA-2'), card('CLA-3', { points: 5 })],
      [],
    );
    expect(pointsOf(group as Group)).toBe(8);
  });

  it('names group keys apart from any sprint id', () => {
    expect(groupKey(null)).toBe('group-none');
    expect(groupKey('S1')).toBe('group-S1');
  });
});

describe('layOut and windowOf', () => {
  const sprints = [sprint('S1', 'active'), sprint('S2', 'planned')];
  const cards = [card('CLA-1', { sprint: 'S1' }), card('CLA-2', { sprint: 'S1' }), card('CLA-3')];
  const groups = groupsOf(cards, sprints);

  it('stacks heads, rows, an empty line and add lines with a gap after each group', () => {
    const layout = layOut(groups, new Set(), SIZES);
    expect(layout.items.map((item) => [item.key, item.top])).toEqual([
      ['group-S1/head', 0],
      ['CLA-1', 40],
      ['CLA-2', 70],
      ['group-S1/add', 100],
      ['group-S2/head', 130],
      ['group-S2/empty', 170],
      ['group-S2/add', 190],
      ['group-none/head', 220],
      ['CLA-3', 260],
      ['group-none/add', 290],
    ]);
    expect(layout.height).toBe(320);
    const row = layout.items[2];
    expect(row?.kind === 'row' && row.index).toBe(1);
  });

  it('has no add lines where the board cannot be changed', () => {
    const layout = layOut(groups, new Set(), SIZES, false);
    expect(layout.items.map((item) => [item.key, item.top])).toEqual([
      ['group-S1/head', 0],
      ['CLA-1', 40],
      ['CLA-2', 70],
      ['group-S2/head', 110],
      ['group-S2/empty', 150],
      ['group-none/head', 180],
      ['CLA-3', 220],
    ]);
    expect(layout.height).toBe(260);
  });

  it('shows only the head of a folded group', () => {
    const layout = layOut(groups, new Set(['group-S1']), SIZES);
    expect(layout.items.slice(0, 2).map((item) => [item.key, item.top])).toEqual([
      ['group-S1/head', 0],
      ['group-S2/head', 50],
    ]);
  });

  it('draws what is on screen, with the margin either side', () => {
    const layout = layOut(groups, new Set(), SIZES);
    expect(windowOf(layout, 75, 40, 0).map((item) => item.key)).toEqual(['CLA-2', 'group-S1/add']);
    expect(windowOf(layout, 75, 40, 10).map((item) => item.key)).toEqual([
      'CLA-1',
      'CLA-2',
      'group-S1/add',
    ]);
    expect(windowOf(layout, 0, 0, 0)).toEqual([]);
    expect(windowOf(layout, 1000, 100, 0)).toEqual([]);
  });

  it('keeps drawing the lines asked for wherever they are', () => {
    const layout = layOut(groups, new Set(), SIZES);
    expect(
      windowOf(layout, 0, 30, 0, new Set(['CLA-3', 'group-none/add', 'CLA-99'])).map(
        (item) => item.key,
      ),
    ).toEqual(['group-S1/head', 'CLA-3', 'group-none/add']);
  });

  it('handles a list of ten thousand rows by halving, not by walking', () => {
    const many = Array.from({ length: 10_000 }, (_, at) => card(`CLA-${at + 1}`));
    const layout = layOut(groupsOf(many, []), new Set(), SIZES);
    const shown = windowOf(layout, 30 * 5_000, 300, 0);
    expect(shown.length).toBe(11);
    expect(shown[0]?.key).toBe('CLA-4999');
  });
});

describe('carrying by keyboard', () => {
  const sprints = [sprint('S1', 'active'), sprint('S2', 'planned'), sprint('S3', 'planned')];
  const cards = [
    card('CLA-1', { sprint: 'S1' }),
    card('CLA-2', { sprint: 'S1' }),
    card('CLA-3', { sprint: 'S3' }),
  ];
  const groups = groupsOf(cards, sprints);

  it('finds a ticket’s spot', () => {
    expect(spotOf(groups, 'CLA-2')).toEqual({ group: 'S1', index: 1 });
    expect(spotOf(groups, 'CLA-9')).toBeUndefined();
  });

  it('steps along a group, then across into the next group’s first or last place', () => {
    expect(carry(groups, { group: 'S1', index: 0 }, 'down', 'CLA-1')).toEqual({
      group: 'S1',
      index: 1,
    });
    expect(carry(groups, { group: 'S1', index: 1 }, 'down', 'CLA-1')).toEqual({
      group: 'S2',
      index: 0,
    });
    expect(carry(groups, { group: 'S2', index: 0 }, 'down', 'CLA-1')).toEqual({
      group: 'S3',
      index: 0,
    });
    expect(carry(groups, { group: 'S3', index: 0 }, 'up', 'CLA-1')).toEqual({
      group: 'S2',
      index: 0,
    });
    expect(carry(groups, { group: 'S2', index: 0 }, 'up', 'CLA-3')).toEqual({
      group: 'S1',
      index: 2,
    });
  });

  it('stays put at either end of the list', () => {
    expect(carry(groups, { group: 'S1', index: 0 }, 'up', 'CLA-1')).toEqual({
      group: 'S1',
      index: 0,
    });
    expect(carry(groups, { group: null, index: 0 }, 'down', 'CLA-3')).toEqual({
      group: null,
      index: 0,
    });
  });

  it('skips folded groups, but not the one it is in', () => {
    const folded = new Set(['group-S2']);
    expect(carry(groups, { group: 'S1', index: 1 }, 'down', 'CLA-1', folded)).toEqual({
      group: 'S3',
      index: 0,
    });
    expect(carry(groups, { group: 'S2', index: 0 }, 'down', 'CLA-1', folded)).toEqual({
      group: 'S3',
      index: 0,
    });
  });

  it('shows the carried ticket at its new spot and nowhere else', () => {
    const moved = placeCarried(groups, 'CLA-1', { group: 'S3', index: 1 });
    expect(moved.map((group) => ids(group.cards))).toEqual([['CLA-2'], [], ['CLA-3', 'CLA-1'], []]);
    // Groups it does not touch are the same objects, so they need not be drawn again.
    expect(moved[1]).toBe(groups[1]);
    expect(placeCarried(groups, 'CLA-9', { group: 'S1', index: 0 })).toEqual(groups);
  });
});

describe('targetAt', () => {
  const sprints = [sprint('S1', 'active'), sprint('S2', 'planned')];
  const cards = [card('CLA-1', { sprint: 'S1' }), card('CLA-2', { sprint: 'S1' })];
  const layout = layOut(groupsOf(cards, sprints), new Set(), SIZES);
  // S1: head 0–40, CLA-1 40–70, CLA-2 70–100, add 100–120, gap; S2: head 130–170, empty 170–190.

  it('lands above or below a row by the half the pointer is in', () => {
    expect(targetAt(layout, 75, 'CLA-9')).toEqual({ group: 'S1', index: 1 });
    expect(targetAt(layout, 90, 'CLA-9')).toEqual({ group: 'S1', index: 2 });
    expect(targetAt(layout, 90, 'CLA-1')).toEqual({ group: 'S1', index: 1 });
  });

  it('lands where it is over its own row', () => {
    expect(targetAt(layout, 45, 'CLA-1')).toEqual({ group: 'S1', index: 0 });
  });

  it('lands at the top over a head and at the end over a foot or an empty line', () => {
    expect(targetAt(layout, 10, 'CLA-9')).toEqual({ group: 'S1', index: 0 });
    expect(targetAt(layout, 110, 'CLA-1')).toEqual({ group: 'S1', index: 1 });
    expect(targetAt(layout, 180, 'CLA-1')).toEqual({ group: 'S2', index: 0 });
  });

  it('lands nowhere in the gap between groups or past the end', () => {
    expect(targetAt(layout, 125, 'CLA-1')).toBeUndefined();
    expect(targetAt(layout, 10_000, 'CLA-1')).toBeUndefined();
  });
});

describe('dropSteps', () => {
  const sprints = [sprint('S1', 'active'), sprint('S2', 'planned')];
  const cards = [
    card('CLA-1', { sprint: 'S1', rank: 'h1' }),
    card('CLA-2', { sprint: 'S1', rank: 'h3' }),
    card('CLA-3', { sprint: 'S1', rank: 'h5' }),
    card('CLA-4', { rank: 'h7' }),
  ];
  const groups = groupsOf(cards, sprints);
  const byId = (id: string) => cards.find((each) => each.id === id) as Card;

  it('sends nothing for a drop where the ticket already is', () => {
    expect(dropSteps(byId('CLA-2'), { group: 'S1', index: 1 }, groups)).toEqual([]);
  });

  it('ranks before the ticket below, and shows a rank between the two at once', () => {
    const [step, ...rest] = dropSteps(byId('CLA-3'), { group: 'S1', index: 0 }, groups);
    expect(rest).toEqual([]);
    expect(step?.name).toBe('ticket.rank');
    expect(step?.input).toEqual({ id: 'CLA-3', before: 'CLA-1' });
    expect((step?.change.rank ?? '') < 'h1').toBe(true);
  });

  it('ranks after the last ticket when dropped at the end', () => {
    const [step] = dropSteps(byId('CLA-1'), { group: 'S1', index: 2 }, groups);
    expect(step?.input).toEqual({ id: 'CLA-1', after: 'CLA-3' });
    expect((step?.change.rank ?? '') > 'h5').toBe(true);
  });

  it('moves the sprint first, then the place', () => {
    const steps = dropSteps(byId('CLA-4'), { group: 'S1', index: 1 }, groups);
    expect(steps.map((step) => [step.name, step.input])).toEqual([
      ['ticket.update', { id: 'CLA-4', sprint: 'S1' }],
      ['ticket.rank', { id: 'CLA-4', before: 'CLA-2' }],
    ]);
    const rank = steps[1]?.change.rank ?? '';
    expect(rank > 'h1' && rank < 'h3').toBe(true);
  });

  it('takes a ticket out of its sprint with null, and needs no rank in an empty group', () => {
    expect(dropSteps(byId('CLA-1'), { group: 'S2', index: 0 }, groups)).toEqual([
      { name: 'ticket.update', input: { id: 'CLA-1', sprint: 'S2' }, change: { sprint: 'S2' } },
    ]);
    const [out] = dropSteps(byId('CLA-1'), { group: null, index: 1 }, groups);
    expect(out).toEqual({
      name: 'ticket.update',
      input: { id: 'CLA-1', sprint: null },
      change: { sprint: undefined },
    });
  });
});

describe('bulkSteps', () => {
  const cards = [
    card('CLA-1', { status: 'todo', assignee: 'ada', priority: 'p1', sprint: 'S1' }),
    card('CLA-2', { status: 'in_progress', priority: 'p2' }),
  ];
  const moved = (_: Card, to: string) => ({ status: to }) as Partial<Card>;

  it('moves only the tickets not already there', () => {
    expect(bulkSteps(cards, 'status', 'in_progress', moved)).toEqual([
      {
        name: 'ticket.move',
        input: { id: 'CLA-1', to: 'in_progress' },
        change: { status: 'in_progress' },
      },
    ]);
  });

  it('assigns and unassigns', () => {
    expect(bulkSteps(cards, 'assignee', 'bharat', moved).map((step) => step.input)).toEqual([
      { id: 'CLA-1', assignee: 'bharat' },
      { id: 'CLA-2', assignee: 'bharat' },
    ]);
    expect(bulkSteps(cards, 'assignee', null, moved)).toEqual([
      {
        name: 'ticket.assign',
        input: { id: 'CLA-1', assignee: null },
        change: { assignee: undefined },
      },
    ]);
  });

  it('sets priority and sprint', () => {
    expect(bulkSteps(cards, 'priority', 'p1', moved).map((step) => step.input)).toEqual([
      { id: 'CLA-2', priority: 'p1' },
    ]);
    expect(bulkSteps(cards, 'sprint', null, moved)).toEqual([
      {
        name: 'ticket.update',
        input: { id: 'CLA-1', sprint: null },
        change: { sprint: undefined },
      },
    ]);
    expect(bulkSteps(cards, 'sprint', 'S1', moved).map((step) => step.input)).toEqual([
      { id: 'CLA-2', sprint: 'S1' },
    ]);
  });

  it('sends nothing for a status or priority of null', () => {
    expect(bulkSteps(cards, 'status', null, moved)).toEqual([]);
    expect(bulkSteps(cards, 'priority', null, moved)).toEqual([]);
  });
});

describe('rangeOf', () => {
  const order = ['CLA-1', 'CLA-2', 'CLA-3', 'CLA-4'];

  it('takes every row between two, either way round', () => {
    expect(rangeOf(order, 'CLA-2', 'CLA-4')).toEqual(['CLA-2', 'CLA-3', 'CLA-4']);
    expect(rangeOf(order, 'CLA-4', 'CLA-2')).toEqual(['CLA-2', 'CLA-3', 'CLA-4']);
    expect(rangeOf(order, 'CLA-3', 'CLA-3')).toEqual(['CLA-3']);
  });

  it('takes the one row when the first is no longer shown, and none when the second is not', () => {
    expect(rangeOf(order, 'CLA-9', 'CLA-2')).toEqual(['CLA-2']);
    expect(rangeOf(order, 'CLA-2', 'CLA-9')).toEqual([]);
  });
});
