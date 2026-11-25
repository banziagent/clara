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
