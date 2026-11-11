/**
 * Playbooks and decisions (D10, D-119): an agent proposes a draft, a person accepts or rejects
 * it, and every step is a file in `.clara` and a line in the log.
 */
import { describe, expect, it } from 'vitest';
import { parseNote } from '../../../library/format/records.js';
import {
  knowledgeAccept,
  knowledgeGet,
  knowledgeList,
  knowledgePropose,
  knowledgeReject,
} from '../../../library/ops/knowledge.js';
import { operationsFor } from '../../../library/ops/registry.js';
import { AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';

const SECOND = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

const MIGRATIONS = {
  kind: 'playbook',
  title: 'Run the migrations before the tests',
  body: 'The test database starts empty. Run `npm run migrate` once, then `npm test`.',
};

async function propose(board: TestBoard, input: Record<string, unknown> = {}) {
  return (await board.run(knowledgePropose, AGENT, { ...MIGRATIONS, ...input })).value.note;
}

function file(board: TestBoard, path: string): string | undefined {
  return board.storage.snapshot()[path];
}

describe('knowledge.propose', () => {
  it('writes a draft named from its title, and logs who proposed it', async () => {
    const board = testBoard();
    const id = await board.create('Add email sign-in');
    const note = await propose(board, {
      labels: ['db', 'db', 'tests'],
      tickets: ['1', id],
      files: ['migrations/', 'src/**/*.sql'],
    });
    expect(note).toEqual({
      kind: 'playbook',
      name: 'run-the-migrations-before-the-tests',
      path: 'playbooks/run-the-migrations-before-the-tests.md',
      title: 'Run the migrations before the tests',
      status: 'draft',
      labels: ['db', 'tests'],
      tickets: [id],
      files: ['migrations/', 'src/**/*.sql'],
      proposed_by: AGENT,
      created: expect.stringMatching(SECOND),
    });
    const text = file(board, note.path) as string;
    expect(parseNote(text, 'playbook', note.name)).toMatchObject({
      status: 'draft',
      body: MIGRATIONS.body,
      tickets: [id],
    });
    const [event] = (await board.events()).filter((each) => each.kind === 'knowledge_proposed');
    expect(event).toMatchObject({
      actor: AGENT,
      data: { kind: 'playbook', name: note.name, title: MIGRATIONS.title },
    });
    expect(event?.ticket).toBeUndefined();
  });

  it('numbers a name made from a title already taken, and refuses a name given that is', async () => {
    const board = testBoard();
    expect((await propose(board)).name).toBe('run-the-migrations-before-the-tests');
    expect((await propose(board)).name).toBe('run-the-migrations-before-the-tests-2');
    // Each kind has its own folder, so a decision may share a playbook's name.
    expect((await propose(board, { kind: 'decision' })).path).toBe(
      'docs/decisions/run-the-migrations-before-the-tests.md',
    );
    const taken = await board.refuse(knowledgePropose, AGENT, {
      ...MIGRATIONS,
      name: 'run-the-migrations-before-the-tests',
    });
    expect(taken.code).toBe('ALREADY_EXISTS');
    expect(taken.hint).toContain('leave the name out');
  });

  it('refuses a ticket that is not there, a path outside the repository and an empty text', async () => {
    const board = testBoard();
    expect(
      (await board.refuse(knowledgePropose, AGENT, { ...MIGRATIONS, tickets: ['9'] })).code,
    ).toBe('NOT_FOUND');
    for (const files of [['../outside'], ['/etc/hosts'], ['src\\email.ts']]) {
      expect((await board.refuse(knowledgePropose, AGENT, { ...MIGRATIONS, files })).code).toBe(
        'INVALID_INPUT',
      );
    }
    expect((await board.refuse(knowledgePropose, AGENT, { ...MIGRATIONS, body: '  ' })).code).toBe(
      'INVALID_INPUT',
    );
    expect(board.storage.snapshot()).not.toHaveProperty(
      'playbooks/run-the-migrations-before-the-tests.md',
    );
  });

  it('is the one knowledge operation an agent reaches over MCP', () => {
    const mcp = operationsFor('mcp').map((op) => op.name);
    expect(mcp.filter((name) => name.startsWith('knowledge.'))).toEqual(['knowledge.propose']);
  });
});

describe('knowledge.accept', () => {
  it('accepts a draft as the person who did, once', async () => {
    const board = testBoard();
    const { name } = await propose(board);
    const first = await board.run(knowledgeAccept, PERSON, { kind: 'playbook', name });
    expect(first.changed).toBe(true);
    expect(first.value).toMatchObject({
      changed: true,
      note: { status: 'accepted', accepted_by: PERSON, proposed_by: AGENT },
    });
    expect(first.value.note.accepted).toMatch(SECOND);
    const again = await board.run(knowledgeAccept, PERSON, { kind: 'playbook', name });
    expect(again.value.changed).toBe(false);
    const kinds = (await board.events()).map((event) => event.kind);
    expect(kinds.filter((kind) => kind === 'knowledge_accepted')).toHaveLength(1);
  });

  it('is a person’s to do', async () => {
    const board = testBoard();
    const { name } = await propose(board);
    const refused = await board.refuse(knowledgeAccept, AGENT, { kind: 'playbook', name });
    expect(refused.code).toBe('PERSON_ONLY');
  });

  it('names the nearest note when the one asked for is not there', async () => {
    const board = testBoard();
    await propose(board);
    const missing = await board.refuse(knowledgeAccept, PERSON, {
      kind: 'playbook',
      name: 'run-the-migrations-before-the-test',
    });
    expect(missing.code).toBe('NOT_FOUND');
    expect(missing.hint).toBe(
      'Did you mean run-the-migrations-before-the-tests? `clara docs list` lists every playbook.',
    );
  });
});

describe('knowledge.reject', () => {
  it('removes a draft and keeps the reason in the log', async () => {
    const board = testBoard();
    const note = await propose(board);
    await board.run(knowledgeReject, PERSON, {
      kind: 'playbook',
      name: note.name,
      reason: 'The README already says this.',
    });
    expect(file(board, note.path)).toBeUndefined();
    const [event] = (await board.events()).filter((each) => each.kind === 'knowledge_rejected');
    expect(event?.data).toEqual({
      kind: 'playbook',
      name: note.name,
      title: MIGRATIONS.title,
      reason: 'The README already says this.',
    });
  });

  it('leaves an accepted note alone and says how to change it', async () => {
    const board = testBoard();
    const { name, path } = await propose(board, { kind: 'decision' });
    await board.run(knowledgeAccept, PERSON, { kind: 'decision', name });
    const refused = await board.refuse(knowledgeReject, PERSON, { kind: 'decision', name });
    expect(refused.code).toBe('NOTE_STATUS');
    expect(refused.hint).toContain(`.clara/${path}`);
    expect(file(board, path)).toBeDefined();
  });
});

describe('knowledge.list and knowledge.get', () => {
  it('lists drafts first, then by kind and name, and reads a hand-written note as accepted', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'docs/decisions/money-is-cents.md',
          content: '# Money is whole cents\n\nNo floats.\n',
        },
        { type: 'write', path: 'playbooks/release.md', content: 'Tag, then push the tag.\n' },
        // Not notes: a folder below, a file that is not Markdown, a name that is not a slug.
        { type: 'write', path: 'playbooks/old/release.md', content: 'Old.\n' },
        { type: 'write', path: 'playbooks/release.txt', content: 'Not a note.\n' },
        { type: 'write', path: 'playbooks/Release Notes.md', content: 'Not a slug.\n' },
      ],
      'Write notes by hand',
    );
    await propose(board);
    const { value } = await board.run(knowledgeList, AGENT, {});
    expect(value.notes.map((note) => [note.status, note.kind, note.name, note.title])).toEqual([
      ['draft', 'playbook', 'run-the-migrations-before-the-tests', MIGRATIONS.title],
      ['accepted', 'decision', 'money-is-cents', 'Money is whole cents'],
      ['accepted', 'playbook', 'release', 'Release'],
    ]);
    const drafts = await board.run(knowledgeList, PERSON, { status: 'draft' });
    expect(drafts.value.notes.map((note) => note.name)).toEqual([
      'run-the-migrations-before-the-tests',
    ]);
    const decisions = await board.run(knowledgeList, PERSON, { kind: 'decision' });
    expect(decisions.value.notes.map((note) => note.name)).toEqual(['money-is-cents']);

    const read = await board.run(knowledgeGet, AGENT, { kind: 'decision', name: 'money-is-cents' });
    expect(read.value.note).toMatchObject({
      status: 'accepted',
      path: 'docs/decisions/money-is-cents.md',
      body: '# Money is whole cents\n\nNo floats.',
    });
  });

  it('leaves out a note it cannot read, and says so', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'playbooks/broken.md',
          content: '---\ntitle: Broken\nstatus: maybe\n---\nText.\n',
        },
      ],
      'Write a broken note',
    );
    const { value, warnings } = await board.run(knowledgeList, PERSON, {});
    expect(value.notes).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^playbooks\/broken\.md cannot be read, so it is left out: /);
  });
});
