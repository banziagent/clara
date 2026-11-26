/**
 * The brain kept as a wiki (D-170): the index a chat reads first, the log of what was added,
 * and the lint that finds what a wiki left to itself loses.
 */
import { describe, expect, it } from 'vitest';
import { buildVault } from '../../../library/brain/vault.js';
import {
  indexBlock,
  lintVault,
  summaryOf,
  withIndex,
  withLogEntry,
} from '../../../library/brain/wiki.js';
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

describe('summaryOf', () => {
  it('gives the first sentence under the title, links as their words', () => {
    const text =
      '---\ntags: [x]\n---\n# Status\n\n- Owns [[sign-in|the sign-in]] and [docs](a.md). More.\n';
    expect(summaryOf(text)).toBe('Owns the sign-in and docs.');
    expect(summaryOf('# Only a title\n')).toBe('');
    expect(summaryOf(`${'word '.repeat(60)}`)).toHaveLength(120);
  });
});

describe('the index', () => {
  const files = [
    { path: 'Home.md', content: '# Home\n\nThe map.\n' },
    { path: 'people/ada.md', content: '# Ada\n\nOwns sign-in.\n' },
    {
      path: 'docs/decisions/tokens.md',
      content: '---\ntitle: Hashed tokens\n---\nOnly the hash.\n',
    },
    { path: 'tickets/CLA-1.md', content: 'A ticket.' },
    { path: 'index.md', content: '' },
  ];
  const notes = buildVault({ files, tickets: new Map(), key: 'CLA' });
  const texts = new Map(files.map((file) => [file.path, file.content]));
  const block = indexBlock(notes, texts);

  it('lists the pages of the wiki by kind, a line on each, not the tickets or itself', () => {
    expect(block.split('\n')).toEqual([
      '<!-- clara:index -->',
      '',
      '## Project',
      '',
      '- [[Home]]: The map.',
      '',
      '## People',
      '',
      '- [[people/ada|Ada]]: Owns sign-in.',
      '',
      '## Decisions',
      '',
      '- [[docs/decisions/tokens|Hashed tokens]]: Only the hash.',
      '',
      '<!-- /clara:index -->',
    ]);
  });

  it('puts the block between its markers and keeps what anyone wrote around it', () => {
    const made = withIndex(undefined, block, 'Acme');
    expect(made).toContain('# Index of Acme');
    const edited = made.replace('# Index of Acme', '# Our index\n\nMine.');
    const again = withIndex(edited, indexBlock([], new Map()), 'Acme');
    expect(again).toContain('Mine.');
    expect(again).toContain('Nothing written yet.');
    expect(again).not.toContain('[[Home]]');
    expect(withIndex('# Hand made\n', block, 'Acme')).toBe(`# Hand made\n\n${block}\n`);
  });

  it('adds to the log, newest last, one line a title', () => {
    const first = withLogEntry(undefined, '2026-11-26', 'init', 'Started', 'Acme');
    expect(first).toContain('# Log of Acme');
    const second = withLogEntry(first, '2026-11-27', 'index', 'Three\n pages', 'Acme');
    expect(
      second.endsWith('## [2026-11-26] init | Started\n\n## [2026-11-27] index | Three pages\n'),
    ).toBe(true);
  });
});

describe('lintVault', () => {
  const tickets = [
    ticket('CLA-1', { labels: ['auth', 'web'] }),
    ticket('CLA-2', { labels: ['auth'], epic: 'CLA-5', body: 'Per [[docs/decisions/kept]].' }),
    ticket('CLA-3', { labels: ['auth'], status: 'done' }),
    ticket('CLA-5', { type: 'epic' }),
  ];
  const files = [
    { path: 'Home.md', content: '# Home\n\nSee [[Plan]] and [[people/ada]].\n' },
    { path: 'people/ada.md', content: '# Ada\n' },
    { path: 'notes/alone.md', content: '# Alone\n' },
    { path: 'docs/decisions/kept.md', content: '# Kept\n' },
    { path: 'docs/decisions/lost.md', content: '# Lost\n\nBack [[Home]].\n' },
    ...tickets.map((each) => ({ path: `tickets/${each.id}.md`, content: each.body })),
  ];
  const notes = buildVault({
    files,
    tickets: new Map(tickets.map((each) => [each.id, each])),
    key: 'CLA',
    people: [],
    sources: [
      { path: '@repo/README.md', content: '# Readme\n' },
      { path: '@repo/docs/A.md', content: 'See [readme](../README.md).' },
      { path: '@repo/docs/B.md', content: '# Nobody reads me\n' },
    ],
  });
  const index = '<!-- clara:index -->\n- [[Home]]\n- [[notes/gone]]\n<!-- /clara:index -->';

  it('finds each thing a wiki loses, what is broken first', () => {
    const found = lintVault({ notes, tickets, index }).map((each) => [each.kind, each.path]);
    expect(found).toEqual([
      ['ghost', 'Home.md'],
      ['index_stale', 'index.md'],
      ['index_missing', 'docs/decisions/kept.md'],
      ['index_missing', 'docs/decisions/lost.md'],
      ['index_missing', 'notes/alone.md'],
      ['index_missing', 'people/ada.md'],
      ['no_epic', 'tickets/CLA-1.md'],
      ['decision', 'docs/decisions/lost.md'],
      ['tag_page', 'tags/auth.md'],
      ['orphan', 'notes/alone.md'],
      ['source', '@repo/docs/B.md'],
    ]);
  });

  it('says nothing of the index where there is none, and of a label that has its page', () => {
    const withPage = buildVault({
      files: [...files, { path: 'tags/auth.md', content: '# Auth\n' }],
      tickets: new Map(tickets.map((each) => [each.id, each])),
      key: 'CLA',
    });
    const kinds = lintVault({ notes: withPage, tickets }).map((each) => each.kind);
    expect(kinds).not.toContain('tag_page');
    expect(kinds).not.toContain('index_missing');
  });
});
