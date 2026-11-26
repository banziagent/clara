/** The second brain as the page draws it (D-165): the graph, the tree, links and the layout. */
import { describe, expect, it } from 'vitest';
import {
  type BrainMap,
  CENTRE,
  foldersAbove,
  graphOf,
  groupOf,
  type MapNote,
  matches,
  neighbours,
  newNotePath,
  splitFront,
  ticketOf,
  treeOf,
  wikiTargets,
  withoutTitle,
} from '../../../web/views/brain/facts.js';
import {
  bodyAt,
  layoutOf,
  placeLabels,
  REST,
  settle,
  step,
  wake,
  warmSteps,
} from '../../../web/views/brain/force.js';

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
    // A graph of 72 notes takes about 240 steps to rest.
    expect(warmSteps(72)).toBe(320);
    expect(warmSteps(1000)).toBe(30);
    expect(warmSteps(5000)).toBe(20);
    expect(warmSteps(0)).toBe(320);
  });
});
