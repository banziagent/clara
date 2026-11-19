import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('Jira CSV import', () => {
  const read = readFixture('jira');
  const item = (id: string) => read.items.find((entry) => entry.original_id === id);

  it('maps status, type and priority by name, and by status category when unknown', () => {
    expect(
      read.items.map((entry) => [entry.original_id, entry.type, entry.status, entry.priority]),
    ).toEqual([
      ['SHOP-1', 'epic', 'in_progress', 'p1'],
      ['SHOP-2', 'story', 'todo', 'p0'],
      ['SHOP-3', 'bug', 'done', 'p2'],
      ['SHOP-4', 'task', 'done', 'p3'],
      ['SHOP-7', 'spike', 'blocked', 'p3'],
      ['SHOP-8', 'chore', 'in_review', 'p3'],
    ]);
  });

  it('reads a quoted summary and description, points, labels, assignee and Jira dates', () => {
    expect(item('SHOP-2')).toEqual({
      original_id: 'SHOP-2',
      title: 'Pay with a saved card, without typing it again',
      type: 'story',
      status: 'todo',
      priority: 'p0',
      points: 5,
      assignee: 'sherwin',
      labels: ['payments', 'needs:design'],
      description:
        'As a returning buyer I want to pick a saved card.\nShe said "it\'s the top ask", so it comes first.',
      criteria: [],
      parent: 'SHOP-1',
      depends_on: [],
      due: '2026-12-15',
    });
  });

  it('turns wiki headings and code blocks into Markdown', () => {
    expect(item('SHOP-1')?.description).toBe(
      '## Goal\nShip the new checkout.\n\n```\ncart.checkout();\n```',
    );
    expect(item('SHOP-1')?.labels).toEqual(['launch', 'Q4 2026']);
  });

  it('finds the parent by issue id or epic link, and labels won’t-do issues cancelled', () => {
    expect(item('SHOP-4')).toMatchObject({ parent: 'SHOP-2', labels: ['cancelled'] });
    expect(item('SHOP-7')).toMatchObject({ parent: 'SHOP-1', points: 3, due: '2026-12-20' });
    expect(item('SHOP-8')).toMatchObject({ points: 1.5 });
    expect(item('SHOP-8')?.parent).toBeUndefined();
  });

  it('warns for every value it drops', () => {
    expect(read.warnings).toEqual([
      'SHOP-1: the assignee "Bharat Kumar" is not a name Clara accepts (one word, such as sherwin), so it was left out.',
      'SHOP-2: the label "needs:design!" was written as "needs:design".',
      'SHOP-3: the estimate "2000" is not 0 to 1000 points, so it was left out.',
      'SHOP-4: the due date "someday" is not a date Clara can read, so it was left out.',
      'SHOP-7: the label "🔥🔥" has nothing Clara can keep, so it was left out.',
      'SHOP-8: its parent 10099 is not in this import, so it was left out.',
    ]);
  });

  it('skips a row without a key or a summary', () => {
    expect(read.skipped).toEqual([
      { reason: 'Row 6 has no issue key.' },
      { original_id: 'SHOP-6', reason: 'It has no title.' },
    ]);
  });

  it('reads the fewest columns, with an unknown status and type', () => {
    const read = readImport('jira', {
      'jira.csv': 'Issue key,Summary,Status,Issue Type\r\nA-1,One,Fancy Custom,Initiative\r\n',
    });
    expect(read.items).toEqual([
      expect.objectContaining({ original_id: 'A-1', status: 'todo', type: 'task', priority: 'p2' }),
    ]);
  });

  it('refuses a CSV that is not a Jira export', () => {
    const error = refusal('jira', { 'jira.csv': 'ID,Title\nENG-1,One\n' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe(
      'The Jira file is not a Jira CSV export: it has no "Summary" and "Issue key" columns.',
    );
    expect(error.hint).toContain('Export CSV (all fields)');
    expect(refusal('jira', { 'jira.csv': '' }).code).toBe('INVALID_INPUT');
  });
});
