/**
 * The vault (D-165): what each note is, what it links to, which links lead nowhere, who may
 * write where, and how a search ranks what it finds.
 */
import { describe, expect, it } from 'vitest';
import {
  backlinksOf,
  buildVault,
  frontOf,
  isNotePath,
  kindOf,
  searchVault,
  writeRefusal,
} from '../../../library/brain/vault.js';
import type { Ticket } from '../../../library/model/types.js';

function ticket(id: string, extra: Partial<Ticket> = {}): Ticket {
  return {
    id,
    title: `Ticket ${id}`,
    type: 'task',
    status: 'todo',
    priority: 'p2',
    labels: [],
    depends_on: [],
    links: { relates: [], duplicates: [] },
    created: '2026-11-01T00:00:00Z',
    updated: '2026-11-01T00:00:00Z',
    body: '',
    ...extra,
  } as Ticket;
}

const files = [
  { path: 'Home.md', content: '# Home\n\nStart at [[Phase 1]] and [[status]].\n' },
  { path: 'idea.md', content: '# The brief\n' },
  {
    path: 'phases/Phase 1.md',
    content:
      '---\ntitle: The first phase\ntags: [plan, q4]\nstatus: active\n---\nShip CLA-1 and [[Ghost note]].\n',
  },
  { path: 'docs/status.md', content: '# Status\n\nCLA-2 waits. Back to [[Home]].\n' },
  { path: 'people/ada.md', content: '# Ada\n' },
  { path: 'repos/api.md', content: '# api\n' },
  { path: 'tickets/CLA-1.md', content: 'Sign-in links that expire.' },
  { path: 'tickets/CLA-2.md', content: 'See [[Home]].' },
];
const tickets = new Map([
  ['CLA-1', ticket('CLA-1', { title: 'Sign-in links', labels: ['auth'], assignee: 'ada' })],
  [
    'CLA-2',
    ticket('CLA-2', {
      title: 'Expire links',
      depends_on: ['CLA-1'],
      repos: ['https://github.com/acme/api.git'],
      assignee: 'agent:claude',
      sprint: 'S-1',
    }),
  ],
]);
const notes = buildVault({ files, tickets, key: 'CLA' });
const note = (path: string) => notes.find((each) => each.path === path);

describe('kinds and paths', () => {
  it('reads what a note is from where it sits', () => {
    expect(kindOf('Home.md')).toBe('home');
    expect(kindOf('idea.md')).toBe('brief');
    expect(kindOf('docs/decisions/cache.md')).toBe('decision');
    expect(kindOf('docs/spec.md')).toBe('doc');
    expect(kindOf('conversations/2026-11-26 planning.md')).toBe('conversation');
    expect(kindOf('loose.md')).toBe('note');
  });

  it('counts Markdown outside the log, attachments, templates and views as notes', () => {
    expect(isNotePath('people/ada.md')).toBe(true);
    expect(isNotePath('config.json')).toBe(false);
    for (const path of [
      'activity/2026-11.md',
      'attachments/a.md',
      'templates/bug.md',
      'views/x.md',
    ]) {
      expect(isNotePath(path)).toBe(false);
    }
  });

  it('keeps the board folders to their own commands, and agents to drafts for knowledge', () => {
    expect(writeRefusal('tickets/CLA-1.md', false)).toMatch(/own commands/);
    expect(writeRefusal('sprints/S-1.md', false)).toMatch(/own commands/);
    expect(writeRefusal('config.json', false)).toMatch(/not a note/);
    expect(writeRefusal('docs/decisions/cache.md', true)).toMatch(/drafts/);
    expect(writeRefusal('playbooks/deploy.md', true)).toMatch(/drafts/);
    expect(writeRefusal('docs/decisions/cache.md', false)).toBeUndefined();
    expect(writeRefusal('people/ada.md', true)).toBeUndefined();
    // Agent profiles say what an agent may run: no note write changes them, a person's either.
    expect(writeRefusal('agents/claude.md', false)).toMatch(/by hand/);
    expect(writeRefusal('Agents/claude.md', true)).toMatch(/by hand/);
    // A disk that ignores case must not let a folder's name in capitals slip past.
    expect(writeRefusal('Tickets/CLA-1.md', true)).toMatch(/own commands/);
    expect(writeRefusal('ACTIVITY/x.md', false)).toMatch(/not a note/);
    expect(writeRefusal('Playbooks/deploy.md', true)).toMatch(/drafts/);
    // Every chat reads the brief and the conventions: only people write them.
    expect(writeRefusal('idea.md', true)).toMatch(/people’s words/);
    expect(writeRefusal('docs/Conventions.md', true)).toMatch(/people’s words/);
    expect(writeRefusal('idea.md', false)).toBeUndefined();
  });

  it('reads front matter, and keeps a note whose front matter does not read', () => {
    expect(frontOf('---\ntags: [a]\n---\nBody\n')).toEqual({
      fields: { tags: ['a'] },
      body: 'Body',
    });
    expect(frontOf('No front matter').fields).toEqual({});
    expect(frontOf('---\n: : [\n---\nStill here\n').body).toContain('Still here');
  });
});

describe('buildVault', () => {
  it('links by wikilink and by ticket id, and keeps links that lead nowhere as ghosts', () => {
    expect(note('phases/Phase 1.md')).toMatchObject({
      title: 'The first phase',
      kind: 'phase',
      tags: ['plan', 'q4'],
      status: 'active',
      links: ['tickets/CLA-1.md'],
      ghosts: ['Ghost note'],
    });
    expect(note('Home.md')?.links).toEqual(['phases/Phase 1.md', 'docs/status.md']);
    // Wikilinks first, in the order written, then the ticket ids named in passing.
    expect(note('docs/status.md')?.links).toEqual(['Home.md', 'tickets/CLA-2.md']);
  });

  it('links a ticket to what its fields name, with no ghost for what has no note yet', () => {
    expect(note('tickets/CLA-1.md')).toMatchObject({
      title: 'Sign-in links',
      status: 'todo',
      tags: ['auth'],
      links: ['people/ada.md'],
      ghosts: [],
    });
    // An agent is not a person; the sprint has no note; the repository's address names repos/api.
    expect(note('tickets/CLA-2.md')?.links).toEqual([
      'tickets/CLA-1.md',
      'repos/api.md',
      'Home.md',
    ]);
    expect(note('tickets/CLA-2.md')?.ghosts).toEqual([]);
  });

  it('sorts notes by path and finds what links to a note', () => {
    expect(notes.map((each) => each.path)).toEqual([
      'docs/status.md',
      'Home.md',
      'idea.md',
      'people/ada.md',
      'phases/Phase 1.md',
      'repos/api.md',
      'tickets/CLA-1.md',
      'tickets/CLA-2.md',
    ]);
    expect(backlinksOf(notes, 'Home.md').map((each) => each.path)).toEqual([
      'docs/status.md',
      'tickets/CLA-2.md',
    ]);
  });
});

describe('searchVault', () => {
  const texts = new Map(files.map((file) => [file.path, file.content]));

  it('needs every word, and ranks a word in the title above one in the text', () => {
    const hits = searchVault(notes, texts, 'links', 10);
    expect(
      hits
        .map((hit) => hit.path)
        .slice(0, 2)
        .sort(),
    ).toEqual(['tickets/CLA-1.md', 'tickets/CLA-2.md']);
    expect(searchVault(notes, texts, 'sign nonesuch', 10)).toEqual([]);
  });

  it('keeps to a folder, a kind or a tag', () => {
    expect(searchVault(notes, texts, 'in:people', 10).map((hit) => hit.path)).toEqual([
      'people/ada.md',
    ]);
    expect(searchVault(notes, texts, 'kind:phase', 10).map((hit) => hit.path)).toEqual([
      'phases/Phase 1.md',
    ]);
    expect(searchVault(notes, texts, 'tag:#auth', 10).map((hit) => hit.path)).toEqual([
      'tickets/CLA-1.md',
    ]);
  });

  it('gives a snippet around the word found, and keeps to the limit', () => {
    const [hit] = searchVault(notes, texts, 'waits', 10);
    expect(hit?.snippet).toContain('CLA-2 waits');
    expect(searchVault(notes, texts, '', 2)).toHaveLength(2);
  });
});

describe('a project wiki (D-170)', () => {
  const board = buildVault({
    files: [
      ...files,
      { path: 'tags/auth.md', content: '# Auth\n\nHow people sign in.\n' },
      {
        path: 'docs/decisions/hashed-tokens.md',
        content:
          '---\ntitle: Hashed tokens\ntickets: [CLA-1, "[[CLA-9]]"]\nrelated: ["[[Phase 1]]"]\nsupersedes: plain-tokens\n---\nSee [the format](../../../docs/FORMAT.md) and `library/model/schemas.ts`.\n',
      },
    ],
    tickets,
    key: 'CLA',
    people: ['ada', 'bea'],
    sources: [
      {
        path: '@repo/README.md',
        content:
          '# Clara\n\nRead [the format](docs/FORMAT.md) and [Home](.clara/Home.md). CLA-2.\n',
      },
      {
        path: '@repo/docs/FORMAT.md',
        content:
          '# Format\n\nBack to [the readme](../README.md); see cli/run.ts and missing/file.ts.\n',
      },
    ],
    code: new Set(['library/model/schemas.ts', 'cli/run.ts']),
  });
  const at = (path: string) => board.find((each) => each.path === path);

  it('makes a note for each label, person and agent the board names, where none is written', () => {
    expect(at('people/bea.md')).toMatchObject({ kind: 'person', virtual: true, links: [] });
    expect(at('agents/claude.md')).toMatchObject({ kind: 'agent', title: 'claude', virtual: true });
    // A page written for a label wins over the one the board would make.
    expect(at('tags/auth.md')).toMatchObject({ kind: 'tag', title: 'Auth' });
    expect(at('tags/auth.md')?.virtual).toBeUndefined();
    expect(at('people/ada.md')?.virtual).toBeUndefined();
  });

  it('ties each ticket to its labels, its agent and its sprint', () => {
    expect(at('tickets/CLA-1.md')?.links).toEqual(
      expect.arrayContaining(['people/ada.md', 'tags/auth.md']),
    );
    expect(at('tickets/CLA-2.md')?.links).toEqual(expect.arrayContaining(['agents/claude.md']));
  });

  it('reads links from a note’s front matter, a ghost for what is not there', () => {
    const decision = at('docs/decisions/hashed-tokens.md');
    expect(decision?.links).toEqual(
      expect.arrayContaining(['tickets/CLA-1.md', 'phases/Phase 1.md']),
    );
    expect(decision?.ghosts).toEqual(['CLA-9', 'plain-tokens']);
  });

  it('reads the repository’s documents, their links from where each sits', () => {
    expect(at('@repo/README.md')).toMatchObject({ kind: 'source', title: 'Clara' });
    expect(at('@repo/README.md')?.links).toEqual(
      expect.arrayContaining(['@repo/docs/FORMAT.md', 'Home.md', 'tickets/CLA-2.md']),
    );
    expect(at('@repo/docs/FORMAT.md')?.links).toEqual(
      expect.arrayContaining(['@repo/README.md', '@code/cli/run.ts']),
    );
    // A link from the board climbs out of .clara to the repository's documents.
    expect(at('docs/decisions/hashed-tokens.md')?.links).toEqual(
      expect.arrayContaining(['@repo/docs/FORMAT.md', '@code/library/model/schemas.ts']),
    );
  });

  it('makes a note of each file a note names that is there, and none of one that is not', () => {
    expect(at('@code/cli/run.ts')).toMatchObject({
      kind: 'code',
      name: 'run.ts',
      title: 'cli/run.ts',
    });
    expect(kindOf('@code/cli/run.ts')).toBe('code');
    expect(board.some((each) => each.path.includes('missing/file.ts'))).toBe(false);
  });

  it('ties a note to a document of the repository it names in passing', () => {
    const named = buildVault({
      files: [
        { path: 'notes/format.md', content: 'The spec is in docs/FORMAT.md, see `cli/run.ts`.' },
      ],
      tickets: new Map(),
      key: 'CLA',
      sources: [{ path: '@repo/docs/FORMAT.md', content: '# Format\n' }],
      code: new Set(['cli/run.ts']),
    });
    expect(named.find((each) => each.path === 'notes/format.md')?.links).toEqual([
      '@repo/docs/FORMAT.md',
      '@code/cli/run.ts',
    ]);
  });

  it('makes no note of its own without the board’s people, as before', () => {
    expect(notes.some((each) => each.virtual === true)).toBe(false);
  });

  it('never writes a file of the repository as a note', () => {
    expect(isNotePath('@repo/README.md')).toBe(false);
    expect(writeRefusal('@repo/README.md', false)).toMatch(/repository/);
    expect(writeRefusal('@code/cli/run.ts', false)).toMatch(/repository/);
  });
});
