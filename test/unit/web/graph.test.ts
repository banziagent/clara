/**
 * The graph view's layout and facts (web/views/graph): columns from dependencies, passes for
 * long edges, loops set aside, fewer crossings than the board's order, and what each ticket on
 * the graph says while agents work.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Run, Runs, Sprint } from '../../../web/client/types.js';
import {
  goingWords,
  graphOf,
  loopWords,
  neighboursOf,
  progressOf,
  progressWords,
  runLine,
  scopeChoices,
  scopeOf,
} from '../../../web/views/graph/facts.js';
import {
  crossings,
  draw,
  type Layout,
  layout,
  type Slot,
} from '../../../web/views/graph/layout.js';
import { card } from './fakes.js';

const deps = (table: Record<string, string[]>) => (id: string) => table[id] ?? [];

/** Each column as the ids in it, a pass written as `>from-to`. */
function names(result: Layout): string[][] {
  return result.columns.map((column) =>
    column.map((slot) => {
      if (slot.kind === 'node') return slot.id;
      const edge = result.edges[slot.edge];
      return `>${edge?.from}-${edge?.to}`;
    }),
  );
}

function columnOf(result: Layout): Map<string, number> {
  const at = new Map<string, number>();
  result.columns.forEach((column, index) => {
    for (const slot of column) if (slot.kind === 'node') at.set(slot.id, index);
  });
  return at;
}

describe('the graph layout', () => {
  it('puts each ticket one column past its furthest dependency', () => {
    const result = layout(['A', 'B', 'C', 'D'], deps({ B: ['A'], C: ['A'], D: ['B', 'C'] }));
    expect(names(result)).toEqual([['A'], ['B', 'C'], ['D']]);
    expect(result.edges).toEqual([
      { from: 'A', to: 'B' },
      { from: 'A', to: 'C' },
      { from: 'B', to: 'D' },
      { from: 'C', to: 'D' },
    ]);
    expect(result.loops).toEqual([]);
  });

  it('gives an edge that skips a column a pass of its own there', () => {
    const result = layout(['A', 'B', 'C'], deps({ B: ['A'], C: ['A', 'B'] }));
    expect(names(result)).toEqual([['A'], ['B', '>A-C'], ['C']]);
  });

  it('leaves out what the list does not hold, a ticket that waits for itself, and repeats', () => {
    const result = layout(['A', 'B'], deps({ A: ['A', 'Z'], B: ['A', 'A', 'Y'] }));
    expect(names(result)).toEqual([['A'], ['B']]);
    expect(result.edges).toEqual([{ from: 'A', to: 'B' }]);
  });

  it('sets aside each edge that closes a loop a hand edit left, and still lays out the rest', () => {
    const result = layout(['A', 'B', 'C'], deps({ A: ['C'], B: ['A'], C: ['B'] }));
    expect(result.loops).toHaveLength(1);
    expect(result.edges).toHaveLength(2);
    expect(names(result).flat().sort()).toEqual(['A', 'B', 'C']);
  });

  it('orders a column to uncross the edges the board’s order would cross', () => {
    // In rank order C sits over D, but C waits for B and D for A: the lines cross.
    const ids = ['A', 'B', 'C', 'D'];
    const table = deps({ C: ['B'], D: ['A'] });
    const ranked: Slot[][] = [
      [
        { kind: 'node', id: 'A' },
        { kind: 'node', id: 'B' },
      ],
      [
        { kind: 'node', id: 'C' },
        { kind: 'node', id: 'D' },
      ],
    ];
    const result = layout(ids, table);
    expect(crossings(ranked, result.edges)).toBe(1);
    expect(crossings(result.columns, result.edges)).toBe(0);
    expect(names(result)).toEqual([
      ['A', 'B'],
      ['D', 'C'],
    ]);
  });

  it('keeps the board’s order where nothing joins the tickets', () => {
    expect(names(layout(['C', 'A', 'B'], deps({})))).toEqual([['C', 'A', 'B']]);
    expect(layout([], deps({}))).toEqual({ columns: [], edges: [], loops: [] });
  });

  it('holds for any dependencies: each ticket once, edges left to right, never more crossings', () => {
    const graph = fc
      .integer({ min: 1, max: 14 })
      .chain((size) =>
        fc.tuple(
          fc.constant(Array.from({ length: size }, (_, i) => `T${i}`)),
          fc.array(fc.tuple(fc.nat(size - 1), fc.nat(size - 1)), { maxLength: size * 3 }),
        ),
      );
    fc.assert(
      fc.property(graph, ([ids, pairs]) => {
        const table: Record<string, string[]> = {};
        for (const [a, b] of pairs) table[`T${a}`] = [...(table[`T${a}`] ?? []), `T${b}`];
        const result = layout(ids, deps(table));
        const placed = names(result)
          .flat()
          .filter((name) => !name.startsWith('>'));
        expect(placed.sort()).toEqual([...ids].sort());
        const at = columnOf(result);
        for (const edge of result.edges) {
          expect(at.get(edge.from) as number).toBeLessThan(at.get(edge.to) as number);
        }
        // Every edge between two tickets is drawn or set aside, once.
        const wanted = new Set(pairs.filter(([a, b]) => a !== b).map(([a, b]) => `T${b}>T${a}`));
        const got = [...result.edges, ...result.loops].map((edge) => `${edge.from}>${edge.to}`);
        expect(got.sort()).toEqual([...wanted].sort());
        // A pass for each column an edge skips.
        const passes = result.columns.flat().filter((slot) => slot.kind === 'pass').length;
        const skipped = result.edges.reduce(
          (sum, edge) => sum + (at.get(edge.to) as number) - (at.get(edge.from) as number) - 1,
          0,
        );
        expect(passes).toBe(skipped);
        // Ordered no worse than the board's order.
        const ranked = result.columns.map((column) =>
          [...column].sort((x, y) => rankOf(x, result) - rankOf(y, result)),
        );
        expect(crossings(result.columns, result.edges)).toBeLessThanOrEqual(
          crossings(ranked, result.edges),
        );
      }),
      { numRuns: 300 },
    );
  });
});

/** Where a slot came in the board's order: a ticket by its number, a pass after them all. */
function rankOf(slot: Slot, result: Layout): number {
  return slot.kind === 'node' ? Number(slot.id.slice(1)) : 1000 + slot.edge + result.edges.length;
}

describe('drawing the graph', () => {
  const sizes = { nodeWidth: 200, nodeHeight: 60, passHeight: 12, columnGap: 40, rowGap: 10 };

  it('sets columns side by side and centres each on the tallest', () => {
    const drawn = draw(layout(['A', 'B', 'C'], deps({ B: ['A'], C: ['A'] })), sizes);
    expect(drawn.width).toBe(440);
    expect(drawn.height).toBe(130);
    expect(drawn.nodes.get('A')).toEqual({ x: 0, y: 35 });
    expect(drawn.nodes.get('B')).toEqual({ x: 240, y: 0 });
    expect(drawn.nodes.get('C')).toEqual({ x: 240, y: 70 });
    // From A's right side to B's left side, bending in the gap.
    expect(drawn.paths[0]).toBe('M200 65 C220 65 220 30 240 30');
  });

  it('runs a long edge level through its pass', () => {
    const drawn = draw(layout(['A', 'B', 'C'], deps({ B: ['A'], C: ['A', 'B'] })), sizes);
    const long = drawn.paths[1] as string;
    expect(long.startsWith('M200 ')).toBe(true);
    expect(long).toMatch(/ H440 /);
    expect(long.endsWith(` 480 ${(drawn.nodes.get('C')?.y as number) + 30}`)).toBe(true);
  });

  it('draws nothing for no tickets', () => {
    expect(draw(layout([], deps({})), sizes)).toEqual({
      width: 0,
      height: 0,
      nodes: new Map(),
      paths: [],
    });
  });
});

const sprint = (id: string, status: Sprint['status'], extra: Partial<Sprint> = {}) =>
  ({ id, name: `Sprint ${id.slice(1)}`, status, ...extra }) as Sprint;

const run = (ticket: string, extra: Partial<Run> = {}) =>
  ({
    ticket,
    agent: 'claude',
    state: 'running',
    started: '2026-11-19T10:00:00.000Z',
    usage: { cost_usd: 0.32, input_tokens: 0, output_tokens: 0, turns: 3 },
    ...extra,
  }) as Run;

const runs = (...list: Run[]) => ({ runs: list }) as unknown as Runs;

describe('the work a graph shows', () => {
  const epic = card('CLA-1', { type: 'epic', title: 'Checkout' });
  const cards = [
    epic,
    card('CLA-2', { epic: 'CLA-1', sprint: 'S2' }),
    card('CLA-3', { epic: 'CLA-1' }),
  ];
  const sprints = [sprint('S1', 'closed'), sprint('S2', 'active'), sprint('S3', 'planned')];

  it('is the sprint the board is on, unless the address names a sprint or an epic', () => {
    expect(scopeOf({}, cards, sprints)).toMatchObject({ kind: 'sprint', id: 'S2' });
    expect(scopeOf({ sprint: 'S1' }, cards, sprints)).toMatchObject({ kind: 'sprint', id: 'S1' });
    expect(scopeOf({ epic: 'CLA-1' }, cards, sprints)).toEqual({
      kind: 'epic',
      id: 'CLA-1',
      name: 'Checkout',
    });
    expect(scopeOf({ sprint: 'S9' }, cards, sprints)).toBeUndefined();
    // Only an epic is an epic's work.
    expect(scopeOf({ epic: 'CLA-2' }, cards, sprints)).toBeUndefined();
  });

  it('is the first epic with work when the board has no sprint', () => {
    expect(scopeOf({}, cards, [])).toMatchObject({ kind: 'epic', id: 'CLA-1' });
    expect(scopeOf({}, [card('CLA-9')], [])).toBeUndefined();
  });

  it('offers the sprints in the board’s order, then the epics with work', () => {
    expect(scopeChoices(cards, sprints).map((choice) => `${choice.key}=${choice.id}`)).toEqual([
      'sprint=S2',
      'sprint=S3',
      'sprint=S1',
      'epic=CLA-1',
    ]);
  });
});

describe('the graph of the work', () => {
  const scope = { kind: 'epic', id: 'CLA-1', name: 'Checkout' } as const;
  const cards = [
    card('CLA-1', { type: 'epic', title: 'Checkout' }),
    card('CLA-2', { epic: 'CLA-1', status: 'done', points: 3 }),
    card('CLA-3', { epic: 'CLA-1', depends_on: ['CLA-2', 'CLA-8'], waiting_for: ['CLA-8'] }),
    card('CLA-4', { epic: 'CLA-1', status: 'in_progress', points: 5, depends_on: ['CLA-2'] }),
    card('CLA-5', {
      epic: 'CLA-1',
      status: 'backlog',
      depends_on: ['CLA-3', 'CLA-4'],
      waiting_for: ['CLA-3', 'CLA-4'],
    }),
    card('CLA-6', { epic: 'CLA-1', status: 'in_review' }),
    card('CLA-7', { epic: 'CLA-1', status: 'blocked' }),
    card('CLA-8', { status: 'in_progress' }),
  ];

  it('holds the work and what it waits for outside, each saying where it is', () => {
    const graph = graphOf(scope, cards, undefined);
    expect(
      [...graph.nodes.values()].map((node) => [node.card.id, node.word, node.outside]),
    ).toEqual([
      ['CLA-8', 'In progress', true],
      ['CLA-2', 'Done', false],
      ['CLA-3', 'Waiting for CLA-8', false],
      ['CLA-4', 'In progress', false],
      ['CLA-5', 'Waiting for 2 tickets', false],
      ['CLA-6', 'In review', false],
      ['CLA-7', 'Blocked', false],
    ]);
    expect(names(graph.layout)).toEqual([
      ['CLA-8', 'CLA-2', 'CLA-6', 'CLA-7'],
      ['CLA-3', 'CLA-4'],
      ['CLA-5'],
    ]);
    expect(neighboursOf(graph, 'CLA-3')).toEqual({ after: ['CLA-8', 'CLA-2'], before: ['CLA-5'] });
  });

  it('says a ticket is ready, or in the backlog, once nothing it waits for is open', () => {
    const graph = graphOf(
      scope,
      [
        card('CLA-2', { epic: 'CLA-1' }),
        card('CLA-3', { epic: 'CLA-1', status: 'backlog', waiting_for: ['CLA-9'] }),
        card('CLA-4', { epic: 'CLA-1', status: 'backlog' }),
      ],
      undefined,
    );
    expect([...graph.nodes.values()].map((node) => node.word)).toEqual([
      'Ready',
      'Waiting for CLA-9',
      'In the backlog',
    ]);
  });

  it('lights a ticket an agent is working on, with its time and spend, and adds them up', () => {
    const graph = graphOf(
      scope,
      cards,
      runs(
        run('CLA-4', { started: '2026-11-19T09:00:00.000Z' }),
        run('CLA-4', { started: '2026-11-19T10:00:00.000Z', usage: { cost_usd: 0.5 } as never }),
        run('CLA-6', { state: 'finished' }),
        run('CLA-8'),
      ),
    );
    expect(graph.nodes.get('CLA-4')?.run?.started).toBe('2026-11-19T10:00:00.000Z');
    expect(graph.nodes.get('CLA-6')?.run).toBeUndefined();
    const progress = progressOf(graph);
    // The run on the ticket outside the work is not the work's spend.
    expect(progress).toEqual({
      done: 1,
      tickets: 6,
      pointsDone: 3,
      points: 8,
      going: 1,
      spent: 0.5,
    });
    expect(progressWords(progress)).toBe('1 of 6 tickets done, 3 of 8 points');
    expect(goingWords(progress)).toBe('An agent working, $0.50 so far');
    expect(goingWords({ ...progress, going: 2, spent: 1.25 })).toBe(
      '2 agents working, $1.25 so far',
    );
    expect(goingWords({ ...progress, going: 0 })).toBeUndefined();
    expect(progressWords({ ...progress, points: 0 })).toBe('1 of 6 tickets done');
  });

  it('says how long a run has gone and what it has spent', () => {
    const now = Date.parse('2026-11-19T10:04:30.000Z');
    expect(runLine(run('CLA-4'), now)).toBe('claude, 4 min, $0.32');
    expect(runLine(run('CLA-4'), Date.parse('2026-11-19T10:00:20.000Z'))).toBe(
      'claude, under a minute, $0.32',
    );
  });

  it('names a loop a hand edit left', () => {
    const graph = graphOf(
      scope,
      [
        card('CLA-2', { epic: 'CLA-1', depends_on: ['CLA-3'] }),
        card('CLA-3', { epic: 'CLA-1', depends_on: ['CLA-2'] }),
      ],
      undefined,
    );
    // The walk starts at CLA-2, the first in rank: the edge back to it closes the loop.
    expect(loopWords(graph)).toEqual(['CLA-3 waits for CLA-2']);
  });
});
