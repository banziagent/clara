import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('Linear CSV import', () => {
  const read = readFixture('linear');
  const item = (id: string) => read.items.find((entry) => entry.original_id === id);

  it('maps workflow states, priorities and types from labels', () => {
    expect(
      read.items.map((entry) => [entry.original_id, entry.status, entry.priority, entry.type]),
    ).toEqual([
      ['ENG-1', 'in_progress', 'p1', 'story'],
      ['ENG-2', 'done', 'p2', 'bug'],
      ['ENG-3', 'backlog', 'p0', 'story'],
      ['ENG-4', 'done', 'p3', 'task'],
      ['ENG-7', 'todo', 'p2', 'task'],
    ]);
  });

  it('reads a full row: estimate, labels, description and the date Linear writes', () => {
    expect(item('ENG-1')).toEqual({
      original_id: 'ENG-1',
      title: 'Sign-in revamp',
      type: 'story',
      status: 'in_progress',
      priority: 'p1',
      points: 3,
      labels: ['Feature', 'Frontend'],
      description: 'Rebuild sign-in.\n\n- email links\n- passkeys',
      criteria: [],
      depends_on: [],
      due: '2026-12-01',
    });
  });

  it('labels a canceled issue, and keeps parents in the import', () => {
    expect(item('ENG-2')).toMatchObject({ labels: ['Bug', 'cancelled'], parent: 'ENG-1' });
    expect(item('ENG-3')).toMatchObject({
      title: 'Rate limit, then lock, after five failed tries',
      parent: 'ENG-1',
      assignee: 'bharat',
      labels: ['Needs QA', 'Improvement'],
      due: '2026-12-10',
    });
    expect(item('ENG-7')?.points).toBe(0.5);
  });

  it('warns for display names, odd labels, estimates, dates and parents it drops', () => {
    expect(read.warnings).toEqual([
      'ENG-1: the assignee "Sherwin Jathanna" is not a name Clara accepts (one word, such as sherwin), so it was left out.',
      'ENG-3: the label "Needs QA ✅" was written as "Needs QA".',
      'ENG-4: the estimate "1000.5" is not 0 to 1000 points, so it was left out.',
      'ENG-4: the due date "next week" is not a date Clara can read, so it was left out.',
      'ENG-4: its parent ENG-404 is not in this import, so it was left out.',
    ]);
  });

  it('skips a row without an ID, and a repeated ID', () => {
    expect(read.skipped).toEqual([
      { reason: 'Row 6 has no ID.' },
      { original_id: 'ENG-1', reason: 'Another item has the same id; the first one is kept.' },
    ]);
  });

  it('reads the fewest columns', () => {
    const read = readImport('linear', { 'linear.csv': 'ID,Title\nENG-9,Nine\n' });
    expect(read.items).toEqual([
      expect.objectContaining({ original_id: 'ENG-9', status: 'todo', priority: 'p2', labels: [] }),
    ]);
  });

  it('refuses a CSV that is not a Linear export', () => {
    const error = refusal('linear', { 'linear.csv': 'Summary,Issue key\nOne,A-1\n' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe(
      'The Linear file is not a Linear CSV export: it has no "ID" and "Title" columns.',
    );
    expect(error.hint).toContain('Export CSV');
  });
});
