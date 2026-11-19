import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { readFixture, refusal } from './read.js';

describe('Vibe Kanban import', () => {
  const read = readFixture('vibe-kanban');

  it('maps every status and keeps the task id', () => {
    expect(
      read.items.map((item) => [item.original_id.slice(0, 8), item.status, item.labels]),
    ).toEqual([
      ['0b9e3c0e', 'todo', []],
      ['1c2d3e4f', 'in_progress', []],
      ['2d3e4f5a', 'in_review', []],
      ['3e4f5a6b', 'done', []],
      ['4f5a6b7c', 'done', ['cancelled']],
      ['5a6b7c8d', 'todo', []],
    ]);
  });

  it('keeps the description and gives every task the defaults', () => {
    expect(read.items[0]).toEqual({
      original_id: '0b9e3c0e-5f1a-4f0b-9a52-1d6c2f0e7a11',
      title: 'Add a settings page',
      type: 'task',
      status: 'todo',
      priority: 'p2',
      labels: [],
      description: 'Settings for the **theme** and the language.',
      criteria: [],
      depends_on: [],
    });
    expect(read.items[1]?.description).toBe('');
    expect(read.items[1]?.parent).toBeUndefined();
  });

  it('skips a task without an id or a title', () => {
    expect(read.skipped).toEqual([
      { reason: 'Entry 7 is not a task with an id.' },
      { original_id: '6b7c8d9e-0000-4a1b-8c2d-3e4f5a6b7c8d', reason: 'It has no title.' },
    ]);
    expect(read.warnings).toEqual([]);
  });

  it('reads a bare array and a { tasks } object, and statuses written another way', () => {
    const task = { id: 'a', title: 'A', status: 'In_Progress' };
    expect(readImport('vibe-kanban', { 't.json': JSON.stringify([task]) }).items[0]?.status).toBe(
      'in_progress',
    );
    const wrapped = readImport('vibe-kanban', { 't.json': JSON.stringify({ tasks: [task, 'x'] }) });
    expect(wrapped.items).toHaveLength(1);
    expect(wrapped.skipped).toEqual([{ reason: 'Entry 2 is not a task with an id.' }]);
  });

  it('refuses JSON without a task list', () => {
    const error = refusal('vibe-kanban', { 't.json': '{"success": false, "message": "nope"}' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/^The Vibe Kanban file is not a list of tasks/);
    expect(error.hint).toContain('/api/tasks');
    expect(refusal('vibe-kanban', { 't.json': '"tasks"' }).message).toMatch(/not a list of tasks/);
    expect(refusal('vibe-kanban', { 't.json': 'tasks:' }).message).toMatch(
      /^The Vibe Kanban file is not JSON/,
    );
  });
});
