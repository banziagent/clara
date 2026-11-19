import { describe, expect, it } from 'vitest';
import { readImport } from '../../../library/import/index.js';
import { fixtureFiles, readFixture, refusal } from './read.js';

describe('Backlog.md import', () => {
  const read = readFixture('backlog-md');
  const item = (id: string) => read.items.find((entry) => entry.original_id === id);

  it('reads the task files of tasks, completed and drafts, and nothing else', () => {
    expect(read.items.map((entry) => [entry.original_id, entry.status])).toEqual([
      ['task-3', 'done'],
      ['draft-1', 'backlog'],
      ['task-1', 'todo'],
      ['task-2', 'in_progress'],
      ['task-2.1', 'blocked'],
      ['task-7', 'done'],
    ]);
  });

  it('reads front matter, criteria and the sections of the body', () => {
    expect(item('task-1')).toEqual({
      original_id: 'task-1',
      title: 'Set up the project',
      type: 'story',
      status: 'todo',
      priority: 'p1',
      assignee: 'sherwin',
      labels: ['setup'],
      description:
        'Create the repository and the **first** build.\n\n### Notes\n\nKeep it small.\n\n## Definition of Done\n\n- [ ] #1 Tests pass\n\n## Implementation Plan\n\n1. Run the generator.',
      criteria: ['The repository exists', 'The build runs on every push'],
      depends_on: [],
    });
  });

  it('keeps the milestone as a label, dependencies in the import and the due date', () => {
    expect(item('task-2')).toMatchObject({
      labels: ['auth', 'frontend', 'milestone:v1'],
      depends_on: ['task-1'],
      due: '2026-12-01',
      assignee: 'sherwin',
      priority: 'p2',
    });
    expect(read.warnings).toEqual([
      'task-2: a ticket has one assignee, so sherwin was kept and bharat left out.',
      'task-2: it waits on task-99, which is not in this import, so that was left out.',
    ]);
  });

  it('reads a subtask with its parent and a body without a Description heading', () => {
    expect(item('task-2.1')).toMatchObject({
      type: 'bug',
      priority: 'p3',
      parent: 'task-2',
      assignee: 'bharat',
      description:
        'Text before any heading.\n\n## Implementation Notes\n\nWaiting on the cookie policy.',
    });
  });

  it('labels a cancelled task, and takes a draft title from its file name', () => {
    expect(item('task-7')?.labels).toEqual(['cancelled']);
    expect(item('draft-1')?.title).toBe('Explore themes');
  });

  it('skips archived tasks and files it cannot read', () => {
    expect(read.skipped).toEqual([
      { original_id: 'task-4', reason: 'It is archived in Backlog.md.' },
      {
        original_id: 'task-5',
        reason: expect.stringMatching(
          /^backlog\/tasks\/task-5 - Broken\.md: The front matter is not valid YAML/,
        ),
      },
      {
        original_id: 'task-6',
        reason: 'backlog/tasks/task-6 - No-front-matter.md has no front matter.',
      },
    ]);
  });

  it('reads Windows paths, CRLF files, single values and a type from labels', () => {
    const read = readImport('backlog-md', {
      'backlog\\tasks\\task-9 - Fix-it.md':
        '---\r\nid: TASK-9\r\nstatus: Review\r\nassignee: "@sherwin"\r\nlabels: bug\r\ndependencies: TASK-9\r\nparent: TASK-1\r\n---\r\n\r\n## Description\r\n\r\nIt broke.\r\n',
      'backlog/tasks/task-10.md': '---\nstatus: Someday\n---\n',
      'backlog/tasks/notes.txt': 'not markdown',
    });
    expect(read.items).toEqual([
      expect.objectContaining({
        original_id: 'TASK-9',
        title: 'Fix it',
        type: 'bug',
        status: 'in_review',
        assignee: 'sherwin',
        labels: ['bug'],
        description: 'It broke.',
        depends_on: [],
      }),
    ]);
    expect(read.skipped).toEqual([{ original_id: 'task-10', reason: 'It has no title.' }]);
    expect(read.warnings).toEqual([
      'TASK-9: its parent TASK-1 is not in this import, so it was left out.',
      'TASK-9: it waits on TASK-9, which is not in this import, so that was left out.',
    ]);
  });

  it('skips a file whose name and front matter give no id', () => {
    const read = readImport('backlog-md', { 'tasks/readme.md': '---\ntitle: Hello\n---\n' });
    expect(read.skipped).toEqual([{ reason: 'It has no id.' }]);
    const bad = readImport('backlog-md', { 'tasks/readme.md': '---\n: [\n---\n' });
    expect(bad.skipped).toEqual([{ reason: expect.stringMatching(/^tasks\/readme\.md: /) }]);
    const bare = readImport('backlog-md', { 'tasks/readme.md': 'no front matter' });
    expect(bare.skipped).toEqual([{ reason: 'tasks/readme.md has no front matter.' }]);
    const archived = readImport('backlog-md', { 'archive/drafts/old.md': '---\nstatus: x\n---\n' });
    expect(archived.skipped).toEqual([{ reason: 'It is archived in Backlog.md.' }]);
  });

  it('leaves out a section with nothing in it', () => {
    const read = readImport('backlog-md', {
      'tasks/task-1 - One.md':
        '---\nid: task-1\n---\n\nBody.\n\n## Implementation Notes\n\n## Description\n',
    });
    expect(read.items[0]?.description).toBe('Body.');
  });

  it('refuses a folder with no task file', () => {
    const files = fixtureFiles('backlog-md');
    const notTasks = Object.fromEntries(
      Object.entries(files).filter(([path]) => /docs|decisions|config/.test(path)),
    );
    const error = refusal('backlog-md', notTasks);
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/^No Backlog\.md task files were found/);
    expect(error.hint).toContain('backlog init');
    expect(refusal('backlog-md', {}).code).toBe('INVALID_INPUT');
  });
});
