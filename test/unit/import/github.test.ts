import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('GitHub Issues import', () => {
  const read = readFixture('github');
  const item = (id: string) => read.items.find((entry) => entry.original_id === id);

  it('keeps the issue number as the original id, in the order of the export', () => {
    expect(read.source).toBe('github');
    expect(read.items.map((entry) => entry.original_id)).toEqual([
      '34',
      '35',
      '36',
      '37',
      '39',
      '41',
    ]);
  });

  it('maps an open issue, its labels, milestone and assignee', () => {
    expect(item('34')).toEqual({
      original_id: '34',
      title: 'Sign-in page is blank after the token expires',
      type: 'bug',
      status: 'todo',
      priority: 'p2',
      labels: ['bug', 'milestone:v1.2'],
      assignee: 'sherwin',
      description:
        'Signing in with an expired token shows a blank page.\n\n- [ ] reproduce on staging\n- [ ] add a test',
      criteria: [],
      depends_on: [],
    });
  });

  it('reads a closed issue as done, with its type and priority from labels', () => {
    expect(item('35')).toMatchObject({ type: 'story', status: 'done', priority: 'p1' });
  });

  it('labels an issue closed as not planned cancelled', () => {
    expect(item('39')).toMatchObject({ status: 'done', labels: ['blocked', 'cancelled'] });
  });

  it('reads the status of an open issue from its labels', () => {
    expect(item('37')?.status).toBe('in_review');
    expect(item('41')).toMatchObject({ status: 'blocked', priority: 'p0', type: 'chore' });
  });

  it('cuts a long title and says so', () => {
    expect(Array.from(item('37')?.title ?? '')).toHaveLength(200);
    expect(item('37')?.title.endsWith('…')).toBe(true);
    expect(read.warnings).toContain('37: the title was cut to 200 characters.');
  });

  it('slugifies labels and drops what cannot be one, with a warning', () => {
    expect(item('36')?.labels).toEqual(['epic', 'launch']);
    expect(read.warnings).toContain('36: the label "🚀 launch" was written as "launch".');
    expect(item('41')?.labels).toEqual(['blocked', 'P0', 'kind/chore']);
    expect(read.warnings).toContain(
      '41: the label "!!!" has nothing Clara can keep, so it was left out.',
    );
  });

  it('drops an assignee Clara cannot name and keeps the next', () => {
    expect(item('36')?.assignee).toBe('bharat');
    expect(read.warnings).toContain(
      '36: the assignee "copilot-swe-agent[bot]" is not a name Clara accepts (one word, such as sherwin), so it was left out.',
    );
  });

  it('skips pull requests, entries without a number or title, and a repeated number', () => {
    expect(read.skipped).toEqual([
      { reason: 'Entry 5 has no issue number.' },
      { original_id: '38', reason: 'It is a pull request, not an issue.' },
      { original_id: '40', reason: 'It has no title.' },
      { reason: 'Entry 9 is not an issue.' },
      { original_id: '34', reason: 'Another item has the same id; the first one is kept.' },
    ]);
  });

  it('reads the REST shape: plain label strings, lower-case state, isPullRequest', () => {
    const rest = readImport('github', {
      'issues.json': JSON.stringify([
        { number: 1, title: 'One', state: 'closed', state_reason: 'completed', labels: ['bug'] },
        { number: 2, title: 'Two', state: 'open', isPullRequest: true },
        { number: '3', title: 'Three', state: 'open', stateReason: 'not planned', labels: 'bug' },
        { number: 0, title: 'Zero' },
      ]),
    });
    expect(rest.items).toEqual([
      expect.objectContaining({ original_id: '1', type: 'bug', status: 'done', labels: ['bug'] }),
      expect.objectContaining({ original_id: '3', type: 'task', status: 'todo', labels: [] }),
    ]);
    expect(rest.skipped).toEqual([
      { original_id: '2', reason: 'It is a pull request, not an issue.' },
      { original_id: '0', reason: 'Entry 4 has no issue number.' },
    ]);
  });

  it('refuses a file that is not JSON, or not a list', () => {
    const notJson = refusal('github', { 'issues.json': '<html>' });
    expect(notJson.code).toBe('INVALID_INPUT');
    expect(notJson.message).toMatch(/^The GitHub Issues file is not JSON: /);
    expect(notJson.hint).toContain('gh issue list --state all');
    expect(refusal('github', { 'issues.json': '{"issues": []}' }).message).toBe(
      'The GitHub Issues file is not a list of issues.',
    );
  });

  it('refuses anything but one file', () => {
    expect(refusal('github', {}).message).toBe(
      'A GitHub Issues import reads one file, and 0 were given.',
    );
    expect(refusal('github', { 'a.json': '[]', 'b.json': '[]' }).message).toBe(
      'A GitHub Issues import reads one file, and 2 were given.',
    );
  });

  it('reads an empty list as nothing to import', () => {
    expect(readImport('github', { 'issues.json': '﻿[]' })).toEqual({
      source: 'github',
      items: [],
      skipped: [],
      warnings: [],
    });
  });
});
