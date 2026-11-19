import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('Beads import', () => {
  const read = readFixture('beads');
  const item = (id: string) => read.items.find((entry) => entry.original_id === id);

  it('maps statuses, types and priorities', () => {
    expect(
      read.items.map((entry) => [entry.original_id, entry.status, entry.type, entry.priority]),
    ).toEqual([
      ['bd-a1b2', 'todo', 'epic', 'p1'],
      ['bd-a1b2.1', 'in_progress', 'task', 'p2'],
      ['bd-c3d4', 'blocked', 'bug', 'p0'],
      ['bd-e5f6', 'done', 'story', 'p3'],
      ['bd-f7g8', 'backlog', 'chore', 'p3'],
      ['bd-k2l3', 'in_progress', 'task', 'p2'],
    ]);
  });

  it('reads the parent, criteria, design and notes of a child issue', () => {
    expect(item('bd-a1b2.1')).toEqual({
      original_id: 'bd-a1b2.1',
      title: 'Add the login form',
      type: 'task',
      status: 'in_progress',
      priority: 'p2',
      assignee: 'sherwin',
      labels: ['auth', 'frontend'],
      description:
        'A form with email and password.\n\n## Design\n\nUse the existing form component.\n\n## Notes\n\nTalked to design on Monday.',
      criteria: ['People can sign in with email', 'Errors are shown under the field'],
      parent: 'bd-a1b2',
      depends_on: [],
    });
  });

  it('keeps blocking dependencies on issues in the import, and its due date', () => {
    expect(item('bd-c3d4')).toMatchObject({ depends_on: ['bd-a1b2.1'], due: '2026-12-15' });
    expect(read.warnings).toContain(
      'bd-c3d4: it waits on bd-zzzz, which is not in this import, so that was left out.',
    );
  });

  it('slugifies labels and drops an assignee that is not one name', () => {
    expect(item('bd-e5f6')?.labels).toEqual(['needs review', 'ui']);
    expect(item('bd-f7g8')?.assignee).toBeUndefined();
    expect(read.warnings).toEqual([
      'bd-e5f6: the label "needs review!!" was written as "needs review".',
      'bd-f7g8: the assignee "Jane Doe" is not a name Clara accepts (one word, such as sherwin), so it was left out.',
      'bd-c3d4: it waits on bd-zzzz, which is not in this import, so that was left out.',
    ]);
  });

  it('skips deleted issues, messages, ephemeral issues and lines it cannot read', () => {
    expect(read.skipped).toEqual([
      { original_id: 'bd-h9i0', reason: 'It was deleted in Beads.' },
      { original_id: 'bd-m5g1', reason: 'It is a Beads message, not work to do.' },
      {
        original_id: 'bd-w1sp',
        reason: 'It is ephemeral in Beads: scratch work that is never meant to be kept.',
      },
      { reason: 'Line 10 is not JSON.' },
      { reason: 'Line 11 is not an issue.' },
      { reason: 'Line 12 has no id.' },
    ]);
  });

  it('reads CRLF lines and an issue with no optional fields', () => {
    const read = readImport('beads', { 'issues.jsonl': '{"id":"bd-1","title":"One"}\r\n\r\n' });
    expect(read.items).toEqual([
      {
        original_id: 'bd-1',
        title: 'One',
        type: 'task',
        status: 'todo',
        priority: 'p2',
        labels: [],
        description: '',
        criteria: [],
        depends_on: [],
      },
    ]);
  });

  it('refuses a file where no line is JSON', () => {
    const error = refusal('beads', { 'issues.jsonl': 'id,title\nbd-1,One\n' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe('The Beads file is not JSON Lines: no line of it is JSON.');
    expect(error.hint).toContain('.beads/issues.jsonl');
  });

  it('reads an empty file as nothing to import', () => {
    expect(readImport('beads', { 'issues.jsonl': '' }).items).toEqual([]);
  });
});
