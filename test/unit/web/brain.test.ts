/** The second brain as the page draws it (D-165): the graph, the tree, links and the layout. */
import { describe, expect, it } from 'vitest';
import {
  type BrainMap,
  CENTRE,
  foldersAbove,
  type GraphFilters,
  graphOf,
  groupOf,
  localGraph,
  type MapNote,
  matches,
  neighbours,
  newNotePath,
  obsidianHref,
  SHOW_EVERYTHING,
  splitFront,
  ticketOf,
  treeOf,
  wikiTargets,
  withoutTitle,
} from '../../../web/views/brain/facts.js';
import {
  type Body,
  bodyAt,
  boundsOf,
  collide,
  FORCE_RANGES,
  FORCES,
  layoutOf,
  placeLabels,
  pushes,
  REST,
  radiusOf,
  settle,
  step,
  wake,
  warmSteps,
} from '../../../web/views/brain/force.js';
import {
  DEFAULT_SETTINGS,
  DISPLAY,
  DISPLAY_RANGES,
  isDefault,
  loadSettings,
  SETTINGS_KEY,
  saveSettings,
  settingsFrom,
} from '../../../web/views/brain/settings.js';

function note(path: string, more: Partial<MapNote> = {}): MapNote {
  const name = (path.split('/').pop() as string).replace(/\.md$/, '');
  return {
    path,
    name,
    title: name,
    kind: 'note',
    tags: [],
    links: [],
    ghosts: [],
    words: 0,
    ...more,
  };
}

const map: BrainMap = {
  project: { name: 'Clara', key: 'CLA' },
  folders: [],
  notes: [
    note('home.md', { kind: 'home', links: ['phases/Phase 1.md'] }),
    note('idea.md', { kind: 'brief', title: 'The brief' }),
    note('phases/Phase 1.md', { kind: 'phase', links: ['tickets/CLA-1.md', 'tickets/CLA-10.md'] }),
    note('tickets/CLA-1.md', { kind: 'ticket', title: 'Log in', links: ['people/ada.md'] }),
    note('tickets/CLA-10.md', { kind: 'ticket', title: 'Log out', tags: ['auth'] }),
    note('tickets/CLA-2.md', { kind: 'ticket', title: 'Sign up', links: ['phases/Phase 1.md'] }),
    note('people/ada.md', { kind: 'person', ghosts: ['Grace'] }),
  ],
};

describe('graphOf', () => {
  it('puts the project at the centre, tied to the top notes and the phases', () => {
    const graph = graphOf(map);
    expect(graph.nodes[0]).toMatchObject({ id: CENTRE, label: 'Clara', group: 'project' });
    const tied = graph.edges
      .filter((edge) => edge.source === CENTRE || edge.target === CENTRE)
      .map((edge) => (edge.source === CENTRE ? edge.target : edge.source))
      .sort();
    expect(tied).toEqual(['home.md', 'idea.md', 'phases/Phase 1.md']);
  });

  it('draws one line for each pair that links either way', () => {
    const graph = graphOf(map);
    const phaseToTwo = graph.edges.filter(
      (edge) =>
        [edge.source, edge.target].includes('phases/Phase 1.md') &&
        [edge.source, edge.target].includes('tickets/CLA-2.md'),
    );
    expect(phaseToTwo).toHaveLength(1);
    expect(graph.nodes.find((node) => node.id === 'phases/Phase 1.md')?.degree).toBe(5);
  });

  it('shows a note linked to but not written yet as a ghost, once', () => {
    const graph = graphOf({
      ...map,
      notes: [...map.notes, note('notes/x.md', { ghosts: ['grace'] })],
    });
    const ghosts = graph.nodes.filter((node) => node.group === 'ghost');
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0]?.path).toBeUndefined();
    expect(ghosts[0]?.degree).toBe(2);
  });

  it('leaves out the groups the legend hides, and their lines', () => {
    const graph = graphOf(map, new Set(['planning', 'other', 'knowledge', 'project']));
    expect(graph.nodes.some((node) => node.group === 'tickets')).toBe(false);
    expect(graph.nodes.some((node) => node.group === 'ghost')).toBe(false);
    const ids = new Set(graph.nodes.map((node) => node.id));
    for (const edge of graph.edges) {
      expect(ids.has(edge.source) && ids.has(edge.target)).toBe(true);
    }
  });

  it('gives each kind of note a group, and each node its neighbours', () => {
    expect(groupOf('decision')).toBe('knowledge');
    expect(groupOf('agent')).toBe('people');
    expect(groupOf('daily')).toBe('talk');
    expect(groupOf('repo')).toBe('other');
    const near = neighbours(graphOf(map));
    expect([...(near.get('tickets/CLA-1.md') ?? [])].sort()).toEqual([
      'people/ada.md',
      'phases/Phase 1.md',
    ]);
  });
});

describe('treeOf', () => {
  it('lists folders first, then notes, with numbers in order', () => {
    const tree = treeOf(map.notes);
    expect(tree.map((entry) => entry.name)).toEqual([
      'people',
      'phases',
      'tickets',
      'home',
      'idea',
    ]);
    const tickets = tree.find((entry) => entry.name === 'tickets');
    expect(tickets?.children.map((entry) => entry.name)).toEqual(['CLA-1', 'CLA-2', 'CLA-10']);
  });

  it('nests folders and opens the way to a note', () => {
    const tree = treeOf([note('docs/decisions/D-1.md'), note('docs/status.md')]);
    expect(tree[0]?.path).toBe('docs');
    expect(tree[0]?.children.map((entry) => entry.path)).toEqual([
      'docs/decisions',
      'docs/status.md',
    ]);
    expect(foldersAbove('docs/decisions/D-1.md')).toEqual(['docs', 'docs/decisions']);
    expect(foldersAbove('home.md')).toEqual([]);
  });
});

describe('finding and linking notes', () => {
  it('keeps a note that has every word of the filter in its title, path or tags', () => {
    const out = map.notes[4] as MapNote;
    expect(matches(out, '')).toBe(true);
    expect(matches(out, 'log AUTH')).toBe(true);
    expect(matches(out, 'tickets out')).toBe(true);
    expect(matches(out, 'log in')).toBe(false);
  });

  it('sends a wikilink to the note it names, or to a new note of that name', () => {
    const to = wikiTargets(map.notes.map((each) => each.path));
    expect(to('Phase 1')).toEqual({ href: '#/brain?note=phases/Phase+1.md', ghost: false });
    expect(to('ADA')).toEqual({ href: '#/brain?note=people/ada.md', ghost: false });
    expect(to('Grace')).toEqual({ href: '#/brain?note=notes/Grace.md', ghost: true });
    expect(newNotePath('people/grace')).toBe('people/grace.md');
    expect(newNotePath('./Ideas.md')).toBe('notes/Ideas.md');
  });

  it('opens a ticket’s file as the ticket', () => {
    expect(ticketOf({ kind: 'ticket', name: 'CLA-1' })).toBe('CLA-1');
    expect(ticketOf({ kind: 'person', name: 'ada' })).toBeUndefined();
  });

  it('drops a first heading that only repeats the title above it', () => {
    expect(withoutTitle('# Phase 2: the board\n\nThe web board.\n', 'Phase 2: the board')).toBe(
      'The web board.\n',
    );
    expect(withoutTitle('\n#  ada  #\nLead.', 'Ada')).toBe('Lead.');
    expect(withoutTitle('# Clara\n\nA board.', 'The brief')).toBe('# Clara\n\nA board.');
    expect(withoutTitle('## Phase 2\n', 'Phase 2')).toBe('## Phase 2\n');
    expect(withoutTitle('No heading', 'No heading')).toBe('No heading');
  });

  it('shows front matter as properties, lists joined', () => {
    const { props, body } = splitFront(
      '---\ntitle: "Ada"\nrole: lead\ntags:\n  - auth\n  - api\n---\n# Ada\n',
    );
    expect(props).toEqual([
      ['title', 'Ada'],
      ['role', 'lead'],
      ['tags', 'auth, api'],
    ]);
    expect(body).toBe('# Ada\n');
    expect(splitFront('# No front\n')).toEqual({ props: [], body: '# No front\n' });
  });
});

describe('the layout', () => {
  it('holds the project at the centre and spreads the notes out until they rest', () => {
    const layout = layoutOf(graphOf(map));
    settle(layout);
    expect(layout.alpha).toBeLessThanOrEqual(REST);
    const centre = layout.byId.get(CENTRE);
    expect(centre).toMatchObject({ x: 0, y: 0, fixed: true });
    const others = layout.bodies.filter((body) => body.id !== CENTRE);
    for (const [index, a] of others.entries()) {
      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
      for (const b of others.slice(index + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(5);
      }
    }
  });

  it('lays out the same vault the same way', () => {
    const a = layoutOf(graphOf(map));
    const b = layoutOf(graphOf(map));
    settle(a);
    settle(b);
    expect(a.bodies.map((body) => [body.x, body.y])).toEqual(
      b.bodies.map((body) => [body.x, body.y]),
    );
  });

  it('keeps the places of the notes a new graph shares with the old', () => {
    const first = layoutOf(graphOf(map));
    settle(first);
    const ada = first.byId.get('people/ada.md');
    const next = layoutOf(graphOf({ ...map, notes: [...map.notes, note('notes/new.md')] }), first);
    expect(next.byId.get('people/ada.md')).toMatchObject({ x: ada?.x, y: ada?.y });
    expect(next.alpha).toBe(0.5);
  });

  it('finds the note under a point, and wakes without starting over', () => {
    const layout = layoutOf(graphOf(map));
    settle(layout);
    const ada = layout.byId.get('people/ada.md');
    expect(bodyAt(layout, ada?.x ?? 0, ada?.y ?? 0)?.id).toBe('people/ada.md');
    expect(bodyAt(layout, 10_000, 10_000)).toBeUndefined();
    wake(layout, 0.3);
    expect(layout.alpha).toBe(0.3);
    step(layout);
    expect(layout.alpha).toBeLessThan(0.3);
  });

  it('parts two notes that start on one spot', () => {
    const layout = layoutOf({
      nodes: [
        { id: 'a', label: 'a', group: 'other', degree: 0 },
        { id: 'b', label: 'b', group: 'other', degree: 0 },
      ],
      edges: [],
    });
    for (const body of layout.bodies) {
      body.x = 3;
      body.y = 3;
    }
    step(layout);
    const [a, b] = layout.bodies;
    expect(Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0))).toBeGreaterThan(0);
  });
});

describe('names on the graph', () => {
  const box = (id: string, x: number, y: number, rank: number) => ({
    id,
    x,
    y,
    w: 40,
    h: 10,
    rank,
  });

  it('keeps the name that matters most where two would cover each other', () => {
    const placed = placeLabels([
      box('small', 0, 0, 1),
      box('hub', 20, 4, 9),
      box('far', 200, 0, 0),
    ]);
    expect([...placed].sort()).toEqual(['far', 'hub']);
  });

  it('leaves a gap between names, and decides ties the same way every time', () => {
    expect(placeLabels([box('a', 0, 0, 1), box('b', 42, 0, 1)], 4).size).toBe(1);
    expect(placeLabels([box('a', 0, 0, 1), box('b', 42, 0, 1)], 0).size).toBe(2);
    expect([...placeLabels([box('b', 0, 0, 1), box('a', 10, 0, 1)])]).toEqual(['a']);
  });
});

describe('laying a graph out before it is drawn', () => {
  it('rests a small graph and keeps a large one quick', () => {
    // A graph of 72 notes takes about 240 steps to rest. The tree's pushes cost n log n, so a
    // large graph is given steps by that, and never fewer than twenty.
    expect(warmSteps(72)).toBe(320);
    expect(warmSteps(1000)).toBe(301);
    expect(warmSteps(5000)).toBe(48);
    expect(warmSteps(100_000)).toBe(20);
    expect(warmSteps(0)).toBe(320);
  });
});

describe('the forces that lay a large graph out (D-170)', () => {
  /** Bodies spread over a square by a fixed rule, so each run is the same. */
  function scattered(count: number): Body[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `n${index}`,
      x: ((index * 7919) % 997) - 498,
      y: ((index * 104_729) % 991) - 495,
      vx: 0,
      vy: 0,
      fixed: false,
      r: 4,
    }));
  }

  it('pushes notes apart nearly as the exact sum would, far quicker', () => {
    const bodies = scattered(400);
    const exact = pushes(bodies, 900, 0);
    const near = pushes(bodies, 900);
    let error = 0;
    let size = 0;
    for (let index = 0; index < exact.length; index++) {
      error += ((near[index] as number) - (exact[index] as number)) ** 2;
      size += (exact[index] as number) ** 2;
    }
    // The tree's sum is within a few parts in a hundred of the exact one, over all the notes.
    expect(Math.sqrt(error / size)).toBeLessThan(0.05);
    expect([...pushes(bodies, 900)]).toEqual([...near]);
  });

  it('parts notes on one spot the same way every time', () => {
    const bodies = scattered(3).map((body) => ({ ...body, x: 0, y: 0 }));
    const once = pushes(bodies, 900);
    expect([...once].some((value) => value !== 0)).toBe(true);
    expect([...pushes(bodies, 900)]).toEqual([...once]);
  });

  it('moves notes that overlap until they only touch, and never one held in place', () => {
    const held = { id: 'a', x: 0, y: 0, vx: 0, vy: 0, fixed: true, r: 10 };
    const free = { id: 'b', x: 5, y: 0, vx: 0, vy: 0, fixed: false, r: 10 };
    collide([held, free], 1);
    expect(held).toMatchObject({ x: 0, y: 0 });
    expect(free.x).toBeGreaterThanOrEqual(20);
    const c = { id: 'c', x: 0, y: 0, vx: 0, vy: 0, fixed: false, r: 5 };
    const d = { id: 'd', x: 4, y: 0, vx: 0, vy: 0, fixed: false, r: 5 };
    collide([c, d], 1);
    expect(d.x - c.x).toBeGreaterThanOrEqual(10);
    expect(c.x + d.x).toBeCloseTo(4);
  });

  it('sizes a note by its lines, the centre never small, as large as the setting asks', () => {
    expect(radiusOf(0)).toBeCloseTo(2.5);
    expect(radiusOf(400)).toBe(20);
    expect(radiusOf(0, true)).toBeGreaterThanOrEqual(12);
    expect(radiusOf(4, false, 2)).toBeCloseTo(radiusOf(4) * 2);
  });

  it('lays out with the forces it is given, and keeps them for the next graph', () => {
    const forces = { ...FORCES, distance: 120 };
    const first = layoutOf(graphOf(map), undefined, forces);
    expect(first.forces).toEqual(forces);
    expect(layoutOf(graphOf(map), first).forces).toEqual(forces);
    settle(first);
    const loose = layoutOf(graphOf(map), undefined, { ...FORCES, distance: 200 });
    const tight = layoutOf(graphOf(map), undefined, { ...FORCES, distance: 16 });
    settle(loose);
    settle(tight);
    const spread = (layout: typeof loose) => {
      const box = boundsOf(layout);
      return box.w * box.h;
    };
    expect(spread(loose)).toBeGreaterThan(spread(tight));
  });
});

describe('what the graph leaves out (D-170)', () => {
  const board: BrainMap = {
    project: { name: 'Payments', key: 'PAY' },
    folders: [],
    notes: [
      note('tickets/PAY-1.md', { kind: 'ticket', links: ['tags/api.md'], status: 'done' }),
      note('tickets/PAY-2.md', { kind: 'ticket', links: ['tags/api.md'], ghosts: ['Billing'] }),
      note('tags/api.md', { kind: 'tag', virtual: true }),
      note('notes/alone.md'),
      note('@repo/README.md', { kind: 'source' }),
    ],
  };

  it('shows everything by default, the repository’s readme tied to the centre', () => {
    const graph = graphOf(board);
    const ids = graph.nodes.map((node) => node.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'tickets/PAY-1.md',
        'tags/api.md',
        'notes/alone.md',
        'ghost:billing',
      ]),
    );
    expect(graph.edges).toContainEqual({ source: CENTRE, target: '@repo/README.md' });
  });

  it('leaves out done tickets, notes not written and notes with no links when asked', () => {
    const ids = (filters: Partial<GraphFilters>) =>
      graphOf(board, undefined, { ...SHOW_EVERYTHING, ...filters }).nodes.map((node) => node.id);
    expect(ids({ done: false })).not.toContain('tickets/PAY-1.md');
    const written = ids({ unwritten: false });
    expect(written).not.toContain('tags/api.md');
    expect(written).not.toContain('ghost:billing');
    const linked = ids({ orphans: false });
    expect(linked).not.toContain('notes/alone.md');
    expect(linked).toContain(CENTRE);
  });

  it('puts labels, the repository and its code in groups of their own', () => {
    expect(groupOf('tag')).toBe('tags');
    expect(groupOf('source')).toBe('sources');
    expect(groupOf('code')).toBe('code');
  });
});

describe('a note’s local graph', () => {
  const chain = {
    nodes: ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      label: id,
      group: 'other' as const,
      path: id,
      degree: 0,
    })),
    edges: [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'd' },
    ],
  };

  it('reaches as many links out as asked, and counts lines only inside it', () => {
    const one = localGraph(chain, 'b', 1);
    expect(one.nodes.map((node) => node.id).sort()).toEqual(['a', 'b', 'c']);
    expect(one.edges).toHaveLength(2);
    expect(one.nodes.find((node) => node.id === 'b')?.degree).toBe(2);
    expect(one.nodes.find((node) => node.id === 'c')?.degree).toBe(1);
    expect(localGraph(chain, 'a', 3).nodes).toHaveLength(4);
  });

  it('is empty for a note the graph does not hold', () => {
    expect(localGraph(chain, 'z', 2)).toEqual({ nodes: [], edges: [] });
  });
});

describe('the graph’s settings', () => {
  it('reads back what was kept, holding each value to its range', () => {
    const kept = settingsFrom(
      JSON.stringify({
        filters: { done: false, orphans: 'yes' },
        display: { arrows: true, size: 99, textAt: Number.NaN },
        forces: { repel: -5, link: 0.2 },
      }),
    );
    expect(kept.filters).toEqual({ ...SHOW_EVERYTHING, done: false });
    expect(kept.display).toEqual({ ...DISPLAY, arrows: true, size: DISPLAY_RANGES.size.max });
    expect(kept.forces).toEqual({ ...FORCES, repel: FORCE_RANGES.repel.min, link: 0.2 });
  });

  it('opens with the defaults where nothing, or nothing readable, was kept', () => {
    expect(settingsFrom(null)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFrom('{not json')).toEqual(DEFAULT_SETTINGS);
    expect(settingsFrom('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(isDefault(settingsFrom(undefined))).toBe(true);
  });

  it('keeps settings in the browser, forgets them at the defaults, and survives a refusal', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    };
    const changed = { ...DEFAULT_SETTINGS, display: { ...DISPLAY, arrows: true } };
    saveSettings(storage, changed);
    expect(store.has(SETTINGS_KEY)).toBe(true);
    expect(loadSettings(storage)).toEqual(changed);
    saveSettings(storage, DEFAULT_SETTINGS);
    expect(store.has(SETTINGS_KEY)).toBe(false);
    const refusing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadSettings(refusing)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(refusing, changed)).not.toThrow();
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('opening a note in Obsidian', () => {
  it('links the file under the board folder, and none for a document outside it', () => {
    expect(obsidianHref('/Users/ana/app/.clara/', 'people/ana smith.md')).toBe(
      `obsidian://open?path=${encodeURIComponent('/Users/ana/app/.clara/people/ana smith.md')}`,
    );
    expect(obsidianHref('C:\\work\\app\\.clara', 'docs/status.md')).toBe(
      `obsidian://open?path=${encodeURIComponent('C:\\work\\app\\.clara\\docs\\status.md')}`,
    );
    expect(obsidianHref('/app/.clara', '@code/README.md')).toBeUndefined();
    expect(obsidianHref('/app/.clara', '../secret.md')).toBeUndefined();
  });
});
