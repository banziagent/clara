/**
 * The second brain's operations (D-165): reading, finding and writing notes in `.clara`, with
 * the board's own files and an agent's knowledge kept to their own ways in.
 */
import { describe, expect, it } from 'vitest';
import {
  brainInit,
  brainMap,
  brainRead,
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
    expect(first.written).toEqual(['Home.md', 'docs/status.md', 'people/ada.md']);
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
    expect(map.notes.map((note) => note.path)).toEqual([
      'people/ada.md',
      'phases/Phase 1.md',
      `tickets/${one}.md`,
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
    expect(people.hits.map((hit) => hit.path)).toEqual(['people/ada.md']);
  });
});

describe('doors', () => {
  it('opens reading and writing to an agent over MCP, and init to the command line only', () => {
    const mcp = operationsFor('mcp').map((operation) => operation.name);
    expect(mcp).toEqual(
      expect.arrayContaining(['brain.map', 'brain.read', 'brain.search', 'brain.write']),
    );
    expect(mcp).not.toContain('brain.init');
    expect(operationsFor('cli').map((operation) => operation.name)).toContain('brain.init');
  });
});
