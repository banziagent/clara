/**
 * The second brain's operations (D-165): reading, finding and writing notes in `.clara`, with
 * the board's own files and an agent's knowledge kept to their own ways in.
 */
import { describe, expect, it } from 'vitest';
import type { RepoSources } from '../../../library/model/changes.js';
import {
  brainCapture,
  brainDelete,
  brainIndex,
  brainInit,
  brainLint,
  brainMap,
  brainRead,
  brainRename,
  brainSearch,
  brainWrite,
  notePathOf,
} from '../../../library/ops/brain.js';
import { operationsFor } from '../../../library/ops/registry.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

describe('notePathOf', () => {
  it('reads the ways a person names a note', () => {
    expect(notePathOf('people/ada')).toBe('people/ada.md');
    expect(notePathOf('.clara/people/ada.md')).toBe('people/ada.md');
    expect(notePathOf('/phases/Phase 1')).toBe('phases/Phase 1.md');
    expect(notePathOf('docs\\status.md')).toBe('docs/status.md');
  });

  it('refuses a path that leaves .clara', () => {
    for (const path of ['../secrets', 'people/../../x', '', '.local/sessions/x', 'notes/.hidden']) {
      expect(() => notePathOf(path)).toThrow(/not a path inside .clara/);
    }
  });
});

describe('brain.init', () => {
  it('lays down Home, status and a note per person, once', async () => {
    const board = testBoard({ name: 'Acme', people: ['ada'] });
    const first = (await board.run(brainInit, PERSON)).value;
    expect(first.written).toEqual([
      'Home.md',
      'docs/status.md',
      'people/ada.md',
      'phases/README.md',
      'meetings/README.md',
      'conversations/README.md',
      'daily/README.md',
      'notes/README.md',
      'index.md',
      'log.md',
    ]);
    const home = board.storage.snapshot()['Home.md'] as string;
    expect(home).toContain('[[status|Status]]');
    expect(home).toContain('`phases`');
    await board.run(brainWrite, PERSON, {
      path: 'docs/status.md',
      text: 'Mine now.',
      version: (await board.run(brainRead, PERSON, { path: 'docs/status' })).value.version,
    });
    const again = (await board.run(brainInit, PERSON)).value;
    expect(again).toEqual({ written: [], kept: first.written });
    expect(board.storage.snapshot()['docs/status.md']).toBe('Mine now.\n');
  });
});

describe('brain.write', () => {
  it('writes a new note, then an edit only with the version it read', async () => {
    const board = testBoard();
    const made = (await board.run(brainWrite, AGENT, { path: 'people/ada', text: '# Ada' })).value;
    expect(made).toEqual({ path: 'people/ada.md', created: true, changed: true });
    expect(board.storage.snapshot()['people/ada.md']).toBe('# Ada\n');

    // Writing over a note without reading it first would lose what is there.
    expect((await board.refuse(brainWrite, AGENT, { path: 'people/ada', text: 'x' })).code).toBe(
      'STALE_EDIT',
    );
    const read = (await board.run(brainRead, PERSON, { path: 'people/ada.md' })).value;
    await board.run(brainWrite, PERSON, {
      path: 'people/ada.md',
      text: '# Ada\n\nOwns sign-in.',
      version: read.version,
    });
    // The first version is stale now.
    const stale = await board.refuse(brainWrite, AGENT, {
      path: 'people/ada.md',
      text: '# Ada, again',
      version: read.version,
    });
    expect(stale.code).toBe('STALE_EDIT');
    expect(stale.message).toMatch(/changed since you read it/);
  });

  it('changes nothing for the same text, and logs each change', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'Same\n' });
    const { version } = (await board.run(brainRead, PERSON, { path: 'notes/a' })).value;
    const same = (await board.run(brainWrite, PERSON, { path: 'notes/a', text: 'Same', version }))
      .value;
    expect(same).toMatchObject({ created: false, changed: false });
    const saved = (await board.events()).filter((event) => event.kind === 'doc_saved');
    expect(saved.map((event) => event.data?.path)).toEqual(['notes/a.md']);
  });

  it('refuses to write the board’s own files, or the log', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    const ticket = await board.refuse(brainWrite, PERSON, { path: `tickets/${id}`, text: 'x' });
    expect(ticket.code).toBe('INVALID_INPUT');
    expect(ticket.hint).toMatch(/clara edit/);
    expect((await board.refuse(brainWrite, PERSON, { path: 'activity/x', text: 'x' })).code).toBe(
      'INVALID_INPUT',
    );
  });

  it('keeps an agent to drafts for decisions and playbooks, and lets a person write them', async () => {
    const board = testBoard();
    const refused = await board.refuse(brainWrite, AGENT, {
      path: 'docs/decisions/cache.md',
      text: '# Cache',
    });
    expect(refused.code).toBe('INVALID_INPUT');
    expect(refused.message).toMatch(/drafts/);
    expect(
      (await board.run(brainWrite, PERSON, { path: 'docs/decisions/cache.md', text: '# Cache' }))
        .value.created,
    ).toBe(true);
  });
});

describe('brain.rename', () => {
  it('moves a note and points every link at it, keeping headings, other words and embeds', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'people/ada.md', text: '# Ada' });
    await board.run(brainWrite, PERSON, {
      path: 'notes/team.md',
      text: 'Ask [[ada]] or [[people/ada#Hours|Ada]], see ![[Ada]].\n\n`[[ada]]` is code.\n',
    });
    await board.run(brainWrite, PERSON, { path: 'notes/other.md', text: 'Nothing here.' });
    const moved = (
      await board.run(brainRename, PERSON, { path: 'people/ada', to: 'people/ada-lovelace' })
    ).value;
    expect(moved).toEqual({
      path: 'people/ada.md',
      to: 'people/ada-lovelace.md',
      relinked: ['notes/team.md'],
      left: [],
    });
    const files = board.storage.snapshot();
    expect(files['people/ada.md']).toBeUndefined();
    expect(files['people/ada-lovelace.md']).toBe('# Ada\n');
    expect(files['notes/team.md']).toBe(
      'Ask [[ada-lovelace]] or [[ada-lovelace#Hours|Ada]], see ![[ada-lovelace]].\n\n`[[ada]]` is code.\n',
    );
    expect(files['notes/other.md']).toBe('Nothing here.\n');
    const saved = (await board.events()).filter((event) => event.kind === 'doc_saved').at(-1);
    expect(saved?.data).toEqual({ path: 'people/ada-lovelace.md', from: 'people/ada.md' });
  });

  it('links by folder when the new name alone would lead to another note', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/plan.md', text: 'Old plan.' });
    await board.run(brainWrite, PERSON, { path: 'plan.md', text: 'The plan.' });
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'See [[notes/plan]].' });
    await board.run(brainRename, PERSON, { path: 'notes/plan.md', to: 'archive-notes/plan.md' });
    expect(board.storage.snapshot()['notes/a.md']).toBe('See [[archive-notes/plan]].\n');
  });

  it('refuses a name that is taken, a note that is not there, and the board’s own files', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'A' });
    await board.run(brainWrite, PERSON, { path: 'notes/b.md', text: 'B' });
    expect(
      (await board.refuse(brainRename, PERSON, { path: 'notes/a.md', to: 'notes/b.md' })).code,
    ).toBe('ALREADY_EXISTS');
    expect(
      (await board.refuse(brainRename, PERSON, { path: 'notes/gone.md', to: 'notes/c.md' })).code,
    ).toBe('NOT_FOUND');
    const id = await board.create('Sign-in');
    for (const to of [
      `tickets/${id}.md`,
      'activity/x.md',
      'agents/x.md',
      '../outside.md',
      'notes/../../x.md',
      '.local/x.md',
    ]) {
      const refused = await board.refuse(brainRename, PERSON, { path: 'notes/a.md', to });
      expect(refused.code, to).toBe('INVALID_INPUT');
    }
    expect(
      (await board.refuse(brainRename, PERSON, { path: `tickets/${id}.md`, to: 'notes/t.md' }))
        .code,
    ).toBe('INVALID_INPUT');
    expect(board.storage.snapshot()['notes/a.md']).toBe('A\n');
    // A leading slash is the board's own root, never the machine's.
    const rooted = (await board.run(brainRename, PERSON, { path: 'notes/a.md', to: '/etc/x.md' }))
      .value;
    expect(rooted.to).toBe('etc/x.md');
  });

  it('leaves the links in a ticket, which changes through its own commands, and says so', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/spec.md', text: 'Spec' });
    const id = await board.create('Sign-in', { description: 'Follows [[spec]].' });
    const moved = (await board.run(brainRename, PERSON, { path: 'notes/spec', to: 'docs/spec' }))
      .value;
    expect(moved.left).toEqual([`tickets/${id}.md`]);
  });

  it('asks an agent for the version it read, and refuses a stale one', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'A' });
    expect(
      (await board.refuse(brainRename, AGENT, { path: 'notes/a.md', to: 'notes/b.md' })).code,
    ).toBe('INVALID_INPUT');
    const { version } = (await board.run(brainRead, AGENT, { path: 'notes/a.md' })).value;
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'A2', version });
    expect(
      (await board.refuse(brainRename, AGENT, { path: 'notes/a.md', to: 'notes/b.md', version }))
        .code,
    ).toBe('STALE_EDIT');
    const now = (await board.run(brainRead, AGENT, { path: 'notes/a.md' })).value.version;
    await board.run(brainRename, AGENT, { path: 'notes/a.md', to: 'notes/b.md', version: now });
    expect(board.storage.snapshot()['notes/b.md']).toBe('A2\n');
  });

  it('keeps an agent out of decisions there too', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'A' });
    const { version } = (await board.run(brainRead, AGENT, { path: 'notes/a.md' })).value;
    const refused = await board.refuse(brainRename, AGENT, {
      path: 'notes/a.md',
      to: 'docs/decisions/a.md',
      version,
    });
    expect(refused.message).toMatch(/drafts/);
  });
});

describe('brain.delete', () => {
  it('deletes a note and names the notes whose links now lead nowhere', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'notes/old.md', text: 'Old' });
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'See [[old]].' });
    const gone = (await board.run(brainDelete, PERSON, { path: 'notes/old' })).value;
    expect(gone).toEqual({ path: 'notes/old.md', linked_from: ['notes/a.md'] });
    expect(board.storage.snapshot()['notes/old.md']).toBeUndefined();
    const deleted = (await board.events()).filter((event) => event.kind === 'doc_deleted');
    expect(deleted.map((event) => event.data?.path)).toEqual(['notes/old.md']);
  });

  it('refuses the board’s own files, paths outside, and an agent without the version', async () => {
    const board = testBoard();
    const id = await board.create('Sign-in');
    for (const path of [
      `tickets/${id}.md`,
      'config.json',
      '../x.md',
      '/etc/passwd',
      'agents/x.md',
    ]) {
      expect((await board.refuse(brainDelete, PERSON, { path })).code, path).toMatch(
        /INVALID_INPUT|NOT_FOUND/,
      );
    }
    expect(board.storage.snapshot()[`tickets/${id}.md`]).toBeDefined();
    await board.run(brainWrite, PERSON, { path: 'notes/a.md', text: 'A' });
    expect((await board.refuse(brainDelete, AGENT, { path: 'notes/a.md' })).code).toBe(
      'INVALID_INPUT',
    );
    expect(board.storage.snapshot()['notes/a.md']).toBe('A\n');
  });

  it('keeps the notes the board reads by name where they are', async () => {
    const board = testBoard();
    for (const path of ['idea.md', 'docs/conventions.md', 'docs/status.md', 'index.md', 'log.md']) {
      await board.run(brainWrite, PERSON, { path, text: 'Kept' });
      const deleted = await board.refuse(brainDelete, PERSON, { path });
      expect(deleted.message, path).toContain('never moved or deleted');
      const moved = await board.refuse(brainRename, PERSON, { path, to: 'notes/elsewhere' });
      expect(moved.message, path).toContain('never moved or deleted');
      expect(board.storage.snapshot()[path], path).toBe('Kept\n');
    }
  });
});

describe('brain.read and brain.map', () => {
  it('gives a note with what it links to and what links to it', async () => {
    const board = testBoard({ key: 'ACME' });
    const one = await board.create('Sign-in links');
    await board.run(brainWrite, PERSON, {
      path: 'phases/Phase 1.md',
      text: `# Phase 1\n\nShip ${one}. See [[people/ada|Ada]] and [[Nowhere]].`,
    });
    await board.run(brainWrite, PERSON, {
      path: 'people/ada.md',
      text: '# Ada\n\nOn [[Phase 1]].',
    });
    const read = (await board.run(brainRead, AGENT, { path: 'phases/Phase 1' })).value;
    expect(read.note).toMatchObject({ kind: 'phase', title: 'Phase 1', ghosts: ['Nowhere'] });
    expect(read.links.map((link) => link.path)).toEqual(['people/ada.md', `tickets/${one}.md`]);
    expect(read.backlinks).toEqual([{ path: 'people/ada.md', title: 'Ada', kind: 'person' }]);

    const map = (await board.run(brainMap, AGENT)).value;
    expect(map.project.key).toBe('ACME');
    // The board's people are notes before anyone writes their page.
    expect(map.notes.map((note) => [note.path, note.virtual ?? false])).toEqual([
      ['people/ada.md', false],
      ['people/bharat.md', true],
      ['people/sherwin.md', true],
      ['phases/Phase 1.md', false],
      [`tickets/${one}.md`, false],
    ]);
    expect(map.folders.map((folder) => folder.folder)).toContain('conversations');
  });

  it('names the closest note when the one asked for is not there', async () => {
    const board = testBoard();
    await board.run(brainWrite, PERSON, { path: 'docs/status.md', text: '# Status' });
    const missing = await board.refuse(brainRead, AGENT, { path: 'docs/statu' });
    expect(missing.code).toBe('NOT_FOUND');
    expect(missing.hint).toBe('Did you mean docs/status.md?');
  });
});

describe('brain.search', () => {
  it('finds notes by their words and counts every match', async () => {
    const board = testBoard();
    await board.create('Expire sign-in links');
    await board.run(brainWrite, PERSON, { path: 'people/ada.md', text: '# Ada\n\nOwns sign-in.' });
    await board.run(brainWrite, PERSON, { path: 'notes/lunch.md', text: '# Lunch' });
    const found = (await board.run(brainSearch, AGENT, { query: 'sign-in', limit: 1 })).value;
    expect(found.total).toBe(2);
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0]?.kind).toBe('ticket');
    const people = (await board.run(brainSearch, AGENT, { query: 'in:people' })).value;
    expect(people.hits.map((hit) => hit.path)).toEqual([
      'people/ada.md',
      'people/bharat.md',
      'people/sherwin.md',
    ]);
  });
});

describe('doors', () => {
  it('opens reading, writing, capture and init to an agent over MCP', () => {
    const mcp = operationsFor('mcp').map((operation) => operation.name);
    expect(mcp).toEqual(
      expect.arrayContaining(['brain.map', 'brain.read', 'brain.search', 'brain.write']),
    );
    expect(mcp).toEqual(
      expect.arrayContaining([
        'brain.lint',
        'brain.index',
        'brain.capture',
        'brain.init',
        'brain.rename',
        'brain.delete',
      ]),
    );
    expect(operationsFor('cli').map((operation) => operation.name)).toContain('brain.init');
  });
});

/** A repository with a readme, a spec and one file of code, read as the checkout would be. */
function withRepository(board: ReturnType<typeof testBoard>, asked: string[][] = []) {
  const documents = new Map([
    ['README.md', '# Acme\n\nRead [the spec](docs/SPEC.md).\n'],
    ['docs/SPEC.md', '# Spec\n\nThe server is `server/app.ts`.\n'],
    ['.clara/Home.md', '# Read as the board, never twice\n'],
  ]);
  const sources: RepoSources = {
    board: '.clara',
    async documents(globs) {
      asked.push([...globs]);
      return {
        files: [...documents].map(([path, content]) => ({ path, content })),
        skipped: 2,
      };
    },
    async existing(paths) {
      return new Set(paths.filter((path) => path === 'server/app.ts'));
    },
  };
  board.session.repo = { changes: async () => undefined, sources };
}

describe('the brain as a project wiki (D-170)', () => {
  it('reads the repository’s documents and the files they name, with the default patterns', async () => {
    const board = testBoard();
    const asked: string[][] = [];
    withRepository(board, asked);
    const map = (await board.run(brainMap, AGENT)).value;
    expect(asked).toEqual([['README.md', 'CHANGELOG.md', 'docs/**/*.md']]);
    expect(map.skipped).toBe(2);
    expect(map.folders.map((folder) => folder.folder)).toEqual(
      expect.arrayContaining(['@repo', '@code', 'tags']),
    );
    const paths = map.notes.map((note) => note.path);
    expect(paths).toEqual(
      expect.arrayContaining(['@repo/README.md', '@repo/docs/SPEC.md', '@code/server/app.ts']),
    );
    expect(paths).not.toContain('@repo/.clara/Home.md');

    const spec = (await board.run(brainRead, AGENT, { path: '@repo/docs/SPEC.md' })).value;
    expect(spec.text).toContain('# Spec');
    expect(spec.version).toBeUndefined();
    expect(spec.links.map((link) => link.path)).toEqual(['@code/server/app.ts']);
    expect(spec.backlinks.map((link) => link.path)).toEqual(['@repo/README.md']);
    const code = (await board.run(brainRead, AGENT, { path: '@code/server/app.ts' })).value;
    expect(code.note.kind).toBe('code');

    const refused = await board.refuse(brainWrite, PERSON, { path: '@repo/README.md', text: 'x' });
    expect(refused.code).toBe('INVALID_INPUT');
    expect(refused.message).toMatch(/file of the repository/);
  });

  it('reads the patterns the config names, and none for an empty list', async () => {
    const board = testBoard({ brain: { sources: [] } });
    const asked: string[][] = [];
    withRepository(board, asked);
    await board.run(brainMap, AGENT);
    expect(asked).toEqual([[]]);
  });

  it('opens a page the board makes from a label, then writes it as a note', async () => {
    const board = testBoard();
    await board.create('Sign-in links', { labels: ['auth'] });
    const made = (await board.run(brainRead, AGENT, { path: 'tags/auth' })).value;
    expect(made.note).toMatchObject({ kind: 'tag', virtual: true });
    expect(made.text).toBe('');
    expect(made.version).toBeUndefined();
    expect(made.backlinks).toHaveLength(1);
    await board.run(brainWrite, AGENT, { path: 'tags/auth', text: '# Auth\n\nSigning in.' });
    const written = (await board.run(brainRead, AGENT, { path: 'tags/auth' })).value;
    expect(written.note.virtual).toBeUndefined();
    expect(written.version).toBeDefined();
  });

  it('lints the brain and counts each kind of finding', async () => {
    const board = testBoard();
    await board.create('One', { labels: ['auth'] });
    await board.create('Two', { labels: ['auth'] });
    await board.create('Three', { labels: ['auth'] });
    await board.run(brainWrite, PERSON, { path: 'notes/alone.md', text: '# Alone\n\n[[Gone]]' });
    const lint = (await board.run(brainLint, AGENT, { limit: 2 })).value;
    // A link to a page not written is no link: the note is alone as well.
    expect(lint.counts).toEqual({ ghost: 1, no_epic: 3, tag_page: 1, orphan: 1 });
    expect(lint.total).toBe(6);
    expect(lint.findings.map((finding) => finding.kind)).toEqual(['ghost', 'no_epic']);
  });

  it('writes the index again, keeps the log, and changes nothing the second time', async () => {
    const board = testBoard({ name: 'Acme' });
    await board.run(brainInit, PERSON);
    await board.run(brainWrite, AGENT, { path: 'notes/cache.md', text: '# Cache\n\nKept a day.' });
    const before = (await board.run(brainLint, AGENT)).value.counts;
    expect(before.index_missing).toBe(1);
    board.env.set('2026-11-27T09:00:00Z');
    const first = (await board.run(brainIndex, AGENT)).value;
    expect(first).toMatchObject({ path: 'index.md', changed: true });
    const files = board.storage.snapshot();
    expect(files['index.md']).toContain('- [[notes/cache|Cache]]: Kept a day.');
    expect(files['log.md']).toMatch(
      /## \[\d{4}-\d\d-\d\d\] init \| The brain is started\n\n## \[2026-11-27\] index \| \d+ pages\n$/,
    );
    expect((await board.run(brainLint, AGENT)).value.counts.index_missing).toBeUndefined();
    expect((await board.run(brainIndex, AGENT)).value.changed).toBe(false);
  });
});

describe('brain.capture (D-171)', () => {
  it('files a meeting with who was there and what it was about, linked, and logs it', async () => {
    const board = testBoard({ people: ['ana', 'raj'] });
    const id = await board.create('Add email sign-in');
    const made = await board.run(brainCapture, AGENT, {
      kind: 'meeting',
      title: 'Sprint 2 planning',
      type: 'planning',
      people: ['ana', 'raj', 'agent:claude'],
      tickets: [id],
      text: 'We commit to sign-in. Billing waits.',
      date: '2026-11-27',
    });
    expect(made.value).toEqual({ path: 'meetings/2026-11-27-sprint-2-planning.md', created: true });
    const text = board.storage.snapshot()[made.value.path] as string;
    expect(text).toContain('type: meeting\nmeeting: planning\ndate: 2026-11-27');
    expect(text).toContain('tags: ["meeting", "planning"]');
    expect(text).toContain(
      'With [[people/ana|ana]], [[people/raj|raj]], [[agents/claude|claude]].',
    );
    expect(text).toContain(`About [[${id}]].`);
    expect(text).toContain('We commit to sign-in. Billing waits.');
    expect(board.storage.snapshot()['log.md']).toContain('meeting | Sprint 2 planning');

    const found = (await board.run(brainSearch, PERSON, { query: 'kind:meeting billing' })).value;
    expect(found.hits.map((hit) => hit.path)).toEqual([made.value.path]);
  });

  it('adds to the note when the same title is captured the same day', async () => {
    const board = testBoard();
    const input = { kind: 'daily', text: 'Shipped sign-in.', date: '2026-11-27' } as const;
    await board.run(brainCapture, PERSON, input);
    const again = await board.run(brainCapture, PERSON, { ...input, text: 'Billing started.' });
    expect(again.value).toEqual({ path: 'daily/2026-11-27.md', created: false });
    const text = board.storage.snapshot()['daily/2026-11-27.md'] as string;
    expect(text.indexOf('Shipped sign-in.')).toBeLessThan(text.indexOf('## Later'));
    expect(text).toContain('Billing started.');
  });

  it('refuses a meeting with no title, a type on a chat, and a ticket that is not there', async () => {
    const board = testBoard();
    expect((await board.refuse(brainCapture, PERSON, { kind: 'meeting', text: 'x' })).code).toBe(
      'INVALID_INPUT',
    );
    const typed = { kind: 'conversation', title: 'A chat', type: 'retro', text: 'x' } as const;
    expect((await board.refuse(brainCapture, PERSON, typed)).code).toBe('INVALID_INPUT');
    const gone = { kind: 'meeting', title: 'Retro', tickets: ['GEN-99'], text: 'x' } as const;
    expect((await board.refuse(brainCapture, PERSON, gone)).code).toBe('NOT_FOUND');
  });

  it('keeps the path inside meetings, whatever the title says', async () => {
    const board = testBoard();
    const made = await board.run(brainCapture, PERSON, {
      kind: 'meeting',
      title: '../../etc/passwd',
      text: 'x',
      date: '2026-11-27',
    });
    expect(made.value.path).toBe('meetings/2026-11-27-etc-passwd.md');
  });
});

describe('brain.init: folders and repositories', () => {
  it('writes a note for each repository the tickets name, and leaves a folder with notes alone', async () => {
    const board = testBoard({ name: 'Acme' });
    await board.create('Add email sign-in', { repos: ['https://github.com/acme/api.git', 'web'] });
    await board.run(brainCapture, PERSON, {
      kind: 'meeting',
      title: 'Kickoff',
      text: 'We start.',
      date: '2026-11-27',
    });
    const { written } = (await board.run(brainInit, PERSON)).value;
    expect(written).toContain('repos/acme-api.md');
    expect(written).toContain('repos/web.md');
    expect(written).not.toContain('meetings/README.md');
    expect(board.storage.snapshot()['repos/acme-api.md']).toContain(
      'repo: "https://github.com/acme/api.git"',
    );
  });
});
