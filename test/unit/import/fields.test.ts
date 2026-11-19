import { describe, expect, it } from 'vitest';
import {
  asText,
  Collector,
  criteriaFromText,
  isCancelled,
  oneLine,
  priorityFromLabels,
  priorityFromName,
  statusFromLabels,
  statusFromName,
  strings,
  toAssignee,
  toDate,
  toLabel,
  typeFromLabels,
  typeFromName,
  words,
} from '../../../library/import/fields.js';

describe('words for statuses, types and priorities', () => {
  it('reduces a name to lower-case words', () => {
    expect(words('  IN-PROGRESS ')).toBe('in progress');
    expect(words('in_progress')).toBe('in progress');
    expect(words('✅')).toBe('');
  });

  it('reads a status by its exact name first, then by the longest phrase in it', () => {
    expect(statusFromName('Ready for Review')).toBe('in_review');
    expect(statusFromName('Ready')).toBe('todo');
    expect(statusFromName('Done ✅')).toBe('done');
    expect(statusFromName('Sprint 4 - In Progress')).toBe('in_progress');
    expect(statusFromName('On Hold')).toBe('blocked');
    expect(statusFromName('Icebox')).toBe('backlog');
    expect(statusFromName("Won't Fix")).toBe('done');
    expect(statusFromName('Purple')).toBeUndefined();
    expect(statusFromName('  ')).toBeUndefined();
  });

  it('knows the statuses that end an item without doing it', () => {
    expect(isCancelled("Won't Do")).toBe(true);
    expect(isCancelled('Closed as Duplicate')).toBe(true);
    expect(isCancelled('Canceled')).toBe(true);
    expect(isCancelled('Done')).toBe(false);
    expect(isCancelled('')).toBe(false);
  });

  it('reads a type by name, or from a label with or without a prefix', () => {
    expect(typeFromName('Sub-task')).toBe('task');
    expect(typeFromName('New Feature')).toBe('story');
    expect(typeFromName('Tech Debt')).toBe('chore');
    expect(typeFromName('Initiative')).toBeUndefined();
    expect(typeFromLabels(['frontend', 'type: bug'])).toBe('bug');
    expect(typeFromLabels(['kind/feature'])).toBe('story');
    expect(typeFromLabels(['Issue Type = Spike'])).toBe('spike');
    expect(typeFromLabels(['frontend'])).toBeUndefined();
    expect(typeFromLabels([])).toBeUndefined();
  });

  it('reads a priority by name, and from labels only when they are plainly about it', () => {
    expect(priorityFromName('Highest')).toBe('p0');
    expect(priorityFromName('Major')).toBe('p1');
    expect(priorityFromName('Normal')).toBe('p2');
    expect(priorityFromName('P4')).toBe('p3');
    expect(priorityFromName('No priority')).toBeUndefined();
    expect(priorityFromLabels(['high'])).toBeUndefined();
    expect(priorityFromLabels(['priority: soon', 'prio:high'])).toBe('p1');
    expect(priorityFromLabels(['Priority/Critical'])).toBe('p0');
    expect(priorityFromLabels([' P3 '])).toBe('p3');
    expect(priorityFromLabels(['p9'])).toBeUndefined();
  });

  it('reads a status from labels with a prefix, or blocked and in progress alone', () => {
    expect(statusFromLabels(['status: purple', 'In Progress'])).toBe('in_progress');
    expect(statusFromLabels(['state=done'])).toBe('done');
    expect(statusFromLabels(['Blocked'])).toBe('blocked');
    expect(statusFromLabels(['bug', 'done'])).toBeUndefined();
  });
});

describe('values', () => {
  it('reads the dates exports write, and refuses ambiguous or impossible ones', () => {
    expect(toDate('2026-12-01')).toBe('2026-12-01');
    expect(toDate(' 2026-12-01T23:30:00-08:00 ')).toBe('2026-12-01');
    expect(toDate('2026-12-01 10:00')).toBe('2026-12-01');
    expect(toDate('2026-02-30')).toBeUndefined();
    expect(toDate('2026-12-012')).toBeUndefined();
    expect(toDate('15/Dec/24 12:00 AM')).toBe('2024-12-15');
    expect(toDate('5-Jan-2026')).toBe('2026-01-05');
    expect(toDate('30/Feb/26')).toBeUndefined();
    expect(toDate('15/Foo/24')).toBeUndefined();
    expect(toDate('Tue Dec 01 2026 00:00:00 GMT+0000 (Coordinated Universal Time)')).toBe(
      '2026-12-01',
    );
    expect(toDate('January 18, 2024')).toBe('2024-01-18');
    expect(toDate('Sept. 3, 2026')).toBe('2026-09-03');
    expect(toDate('03/04/2024')).toBeUndefined();
    expect(toDate('next week')).toBeUndefined();
    expect(toDate('')).toBeUndefined();
  });

  it('puts text on one line', () => {
    expect(oneLine('\ta b\u0000c  d\r\n')).toBe('a b c d');
    expect(oneLine('\u0085 ')).toBe('');
  });

  it('makes a label valid, or gives up on one with nothing to keep', () => {
    expect(toLabel('good first issue')).toBe('good first issue');
    expect(toLabel('Q&A, copy')).toBe('Q-A- copy');
    expect(toLabel('🚀 launch 🚀')).toBe('launch');
    expect(toLabel('--x--')).toBe('x');
    expect(toLabel('a\n\nb')).toBe('a b');
    expect(toLabel('kind/bug')).toBe('kind/bug');
    expect(toLabel('ünïcode')).toBe('ünïcode');
    expect(toLabel('x'.repeat(80))).toBe('x'.repeat(49));
    expect(toLabel(`${'x'.repeat(48)} y`)).toBe('x'.repeat(48));
    expect(toLabel('🚀')).toBeUndefined();
    expect(toLabel('')).toBeUndefined();
  });

  it('takes a name as an assignee without its @, and refuses what is not one', () => {
    expect(toAssignee('@sherwin')).toBe('sherwin');
    expect(toAssignee(' bharat_k ')).toBe('bharat_k');
    expect(toAssignee('agent:claude')).toBe('agent:claude');
    expect(toAssignee('Jane Doe')).toBeUndefined();
    expect(toAssignee('system')).toBeUndefined();
    expect(toAssignee('a@b.com')).toBeUndefined();
    expect(toAssignee('')).toBeUndefined();
  });

  it('lists criteria without their bullets, numbers and checkboxes', () => {
    expect(
      criteriaFromText(
        '## Criteria\r\n- [ ] #1 One\n* [x] Two\n+ Three\n1. Four\n2) Five\n[X] Six\n\n-\nSeven',
      ),
    ).toEqual(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']);
    expect(criteriaFromText('')).toEqual([]);
  });

  it('reads strings and numbers as text, and nothing else', () => {
    expect(asText('a')).toBe('a');
    expect(asText(12)).toBe('12');
    expect(asText(Number.NaN)).toBe('');
    expect(asText(null)).toBe('');
    expect(asText({ name: 'a' })).toBe('');
    expect(strings(['a', 1, null, ' ', { b: 1 }])).toEqual(['a', '1']);
    expect(strings('a')).toEqual([]);
  });
});

describe('Collector', () => {
  const draft = { original_id: 'X-1', title: 'One', status: 'todo' } as const;

  it('fills the defaults of a bare draft', () => {
    const out = new Collector('jira');
    out.add(draft);
    expect(out.result()).toEqual({
      source: 'jira',
      items: [
        {
          original_id: 'X-1',
          title: 'One',
          type: 'task',
          status: 'todo',
          priority: 'p2',
          labels: [],
          description: '',
          criteria: [],
          depends_on: [],
        },
      ],
      skipped: [],
      warnings: [],
    });
  });

  it('skips a draft without an id, and matches ids without case', () => {
    const out = new Collector('backlog-md');
    out.add({ ...draft, original_id: ' \n ' });
    out.add(draft);
    out.add({ ...draft, original_id: 'x-1' });
    out.skip('  ', 'blank ids are left out of a skip');
    expect(out.result().skipped).toEqual([
      { reason: 'It has no id.' },
      { original_id: 'x-1', reason: 'Another item has the same id; the first one is kept.' },
      { reason: 'blank ids are left out of a skip' },
    ]);
  });

  it('puts the title on one line', () => {
    const out = new Collector('github');
    out.add({ ...draft, title: 'Two\nlines\t ' });
    expect(out.result().items[0]?.title).toBe('Two lines');
  });

  it('keeps points as numbers and drops what is not 0 to 1000', () => {
    const out = new Collector('linear');
    out.add({ ...draft, original_id: 'A', points: 8 });
    out.add({ ...draft, original_id: 'B', points: ' 2.5 ' });
    out.add({ ...draft, original_id: 'C', points: 'three' });
    out.add({ ...draft, original_id: 'D', points: -1 });
    out.add({ ...draft, original_id: 'E', points: '  ' });
    const read = out.result();
    expect(read.items.map((item) => item.points)).toEqual([
      8,
      2.5,
      undefined,
      undefined,
      undefined,
    ]);
    expect(read.warnings).toEqual([
      'C: the estimate "three" is not 0 to 1000 points, so it was left out.',
      'D: the estimate "-1" is not 0 to 1000 points, so it was left out.',
    ]);
  });

  it('keeps one assignee, without warning when a name repeats', () => {
    const out = new Collector('trello');
    out.add({ ...draft, assignees: ['', '@sherwin', 'sherwin', 'bharat'] });
    const read = out.result();
    expect(read.items[0]?.assignee).toBe('sherwin');
    expect(read.warnings).toEqual([
      'X-1: a ticket has one assignee, so sherwin was kept and bharat left out.',
    ]);
  });

  it('dedupes labels after making them valid, and ignores blank ones', () => {
    const out = new Collector('github');
    out.add({ ...draft, labels: ['ui', ' ', 'ui!', 'ui'] });
    const read = out.result();
    expect(read.items[0]?.labels).toEqual(['ui']);
    expect(read.warnings).toEqual(['X-1: the label "ui!" was written as "ui".']);
  });

  it('cuts long criteria and moves those past a hundred into the description', () => {
    const out = new Collector('trello');
    const criteria = [' ', 'a'.repeat(600), ...Array.from({ length: 101 }, (_, i) => `c${i}`)];
    out.add({ ...draft, description: 'Intro.\r\n', criteria });
    const read = out.result();
    const item = read.items[0];
    expect(item?.criteria).toHaveLength(100);
    expect(Array.from(item?.criteria[0] ?? '')).toHaveLength(500);
    expect(item?.criteria[0]?.endsWith('…')).toBe(true);
    expect(item?.criteria[99]).toBe('c98');
    expect(item?.description).toBe('Intro.\n\nMore acceptance criteria:\n\n- [ ] c99\n- [ ] c100');
    expect(read.warnings).toEqual([
      'X-1: an acceptance criterion was cut to 500 characters.',
      'X-1: a ticket holds 100 acceptance criteria, so the other 2 were added to the description.',
    ]);
  });

  it('cuts a description past 100,000 characters', () => {
    const out = new Collector('beads');
    out.add({ ...draft, description: 'é'.repeat(100_001) });
    const read = out.result();
    expect(Array.from(read.items[0]?.description ?? '')).toHaveLength(100_000);
    expect(read.warnings).toEqual(['X-1: the description was cut to 100000 characters.']);
  });

  it('resolves parents and dependencies to the ids in the import, as they are written there', () => {
    const out = new Collector('jira');
    out.add({ ...draft, original_id: 'P-1' });
    out.add({
      ...draft,
      original_id: 'P-2',
      parent: 'p-1',
      depends_on: ['p-1', 'P-1', ' ', 'P-2'],
    });
    out.add({ ...draft, original_id: 'P-3', parent: 'P-3' });
    const read = out.result();
    expect(read.items[1]).toMatchObject({ parent: 'P-1', depends_on: ['P-1'] });
    expect(read.items[2]?.parent).toBeUndefined();
    expect(read.warnings).toEqual([
      'P-2: it waits on P-2, which is not in this import, so that was left out.',
      'P-3: its parent P-3 is not in this import, so it was left out.',
    ]);
  });
});
