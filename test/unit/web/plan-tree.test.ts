/** The plan beside the idea: its tree, the words beside each item, and what an edit sends. */
import { describe, expect, it } from 'vitest';
import {
  STORY_TYPES as LIBRARY_STORY_TYPES,
  type Plan,
  planSchema,
} from '../../../library/model/plan.js';
import { typedCriteria } from '../../../web/lib/ticket-text.js';
import {
  appliedMessage,
  branches,
  changeFacts,
  EDITABLE,
  editOf,
  firstPlan,
  formOf,
  holds,
  itemName,
  STORY_TYPES,
  sprintName,
  statusWord,
  storyFacts,
  ticketKey,
  withSkip,
  wordsOf,
} from '../../../web/views/idea/plan-tree.js';

/** The item at `index`, which the test knows is there. */
function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`nothing at ${index}`);
  return item;
}

function plan(content: Record<string, unknown>): Plan {
  return planSchema.parse({
    v: 1,
    id: '01JD0000000000000000000000',
    status: 'review',
    created: '2026-11-18T09:00:00.000Z',
    by: 'agent:claude',
    summary: 'Ship the money module, then the reports on top of it.',
    ...content,
  });
}

const PLAN = plan({
  epics: [
    { ref: 'E1', title: 'Money' },
    { ref: 'E2', title: 'Reports, later' },
  ],
  stories: [
    { ref: 'S1', title: 'Parse amounts', epic: 'e1', points: 3, sprint: 1, criteria: ['a', 'b'] },
    { ref: 'S2', title: 'Fix rounding', type: 'bug', epic: 'PAY-4', priority: 'p0' },
    { ref: 'S3', title: 'Format amounts', epic: 'E1', depends_on: ['S1', 'PAY-2'], sprint: 2 },
    { ref: 'S4', title: 'A loose story' },
    { ref: 'S5', title: 'Rounding tests', epic: '4' },
  ],
  sprints: [{ name: 'Money in', goal: 'Amounts parse.' }],
});

const BOARD = { 'PAY-4': { title: 'Rounding', status: 'todo', type: 'epic' } };

describe('the plan as a tree', () => {
  it('hangs stories from the plan’s epics, then the board’s, then from none', () => {
    const tree = branches(PLAN, BOARD, 'PAY');
    expect(tree.map((branch) => branch.epic)).toEqual([
      { kind: 'plan', epic: PLAN.epics[0] },
      // An epic of the plan with no story yet still shows, so it can be left out or filled.
      { kind: 'plan', epic: PLAN.epics[1] },
      { kind: 'board', id: 'PAY-4', ticket: BOARD['PAY-4'] },
      { kind: 'none' },
    ]);
    expect(tree.map((branch) => branch.stories.map((story) => story.ref))).toEqual([
      ['S1', 'S3'],
      [],
      // `4` names PAY-4 on this board, as the plan's own check reads it.
      ['S2', 'S5'],
      ['S4'],
    ]);
  });

  it('keeps a story under an epic that is nowhere, where its problem can be seen', () => {
    const lost = plan({ stories: [{ ref: 'S1', title: 'Orphan', epic: 'PAY-99' }] });
    expect(branches(lost, {}, 'PAY')).toEqual([
      { epic: { kind: 'board', id: 'PAY-99', ticket: undefined }, stories: [lost.stories[0]] },
    ]);
    expect(branches(plan({}), {}, 'PAY')).toEqual([]);
  });

  it('reads a pointer as this board names it', () => {
    expect(ticketKey('12', 'GEN')).toBe('GEN-12');
    expect(ticketKey(' gen-12 ', 'GEN')).toBe('GEN-12');
  });
});

describe('the words beside each item', () => {
  it('says only what differs from a plain story', () => {
    const [s1, s2, s3, s4] = [0, 1, 2, 3].map((n) => storyFacts(PLAN, nth(PLAN.stories, n)));
    expect(s1).toEqual(['3 points', 'Money in', '2 criteria']);
    expect(s2).toEqual(['bug', 'P0']);
    // A sprint past the ones the plan names still has a name.
    expect(s3).toEqual(['Sprint 2', 'waits for S1, PAY-2']);
    expect(s4).toEqual([]);
    expect(sprintName(PLAN, undefined)).toBeUndefined();
  });

  it('says which ticket on the board a story from a split is part of', () => {
    const split = plan({
      stories: [{ ref: 'S1', title: 'Send the link', parent: 'pay-7', depends_on: ['S2'] }],
    });
    expect(storyFacts(split, nth(split.stories, 0))).toEqual(['part of PAY-7', 'waits for S2']);
  });

  it('says what a change does to its ticket', () => {
    const changed = plan({
      changes: [
        {
          id: 'PAY-2',
          title: 'Parse amounts in cents',
          points: 1,
          labels: ['money'],
          criteria: ['x'],
          description: 'New.',
          reason: 'The idea says cents.',
        },
        { id: 'PAY-3', reason: 'Nothing but a reason.' },
      ],
    });
    expect(changeFacts(nth(changed.changes, 0))).toEqual([
      'retitled “Parse amounts in cents”',
      '1 point',
      'labelled money',
      '1 criterion added',
      'a new description',
    ]);
    expect(changeFacts(nth(changed.changes, 1))).toEqual([]);
  });

  it('counts what a plan holds and names its standing', () => {
    expect(holds({ epics: 2, stories: 5, changes: 1, obsolete: 1 })).toBe(
      '2 epics, 5 stories, 1 change, 1 obsolete',
    );
    expect(holds({ epics: 0, stories: 1, changes: 0, obsolete: 0 })).toBe('1 story');
    expect(holds({ epics: 0, stories: 0, changes: 0, obsolete: 0 })).toBe('nothing kept');
    expect(statusWord('review')).toBe('Waiting for review');
    expect(statusWord('applied')).toBe('Applied');
    expect(statusWord('discarded')).toBe('Discarded');
  });

  it('opens the newest plan waiting for review, else the newest', () => {
    const summary = (id: string, status: Plan['status']) => ({
      id,
      status,
      created: '2026-11-18T09:00:00.000Z',
      by: 'agent:claude',
      summary: '',
      epics: 0,
      stories: 0,
      changes: 0,
      obsolete: 0,
    });
    expect(
      firstPlan([summary('c', 'applied'), summary('b', 'review'), summary('a', 'review')])?.id,
    ).toBe('b');
    expect(firstPlan([summary('c', 'discarded'), summary('b', 'applied')])?.id).toBe('c');
    expect(firstPlan([])).toBeUndefined();
  });

  it('says what applying put on the board', () => {
    const applied = (created: number, changed: number, archived: number, sprints: number) => ({
      plan: PLAN,
      created: Array.from({ length: created }, (_, n) => `PAY-${n + 10}`),
      changed: Array.from({ length: changed }, (_, n) => `PAY-${n + 1}`),
      archived: Array.from({ length: archived }, (_, n) => `PAY-${n + 5}`),
      sprints: Array.from({ length: sprints }, (_, n) => `Sprint ${n + 1}`),
    });
    expect(appliedMessage(applied(4, 1, 1, 2))).toBe(
      'Applied the plan: 4 new tickets, 1 changed, 1 archived, 2 sprints.',
    );
    expect(appliedMessage(applied(1, 0, 0, 0))).toBe('Applied the plan: 1 new ticket.');
    expect(appliedMessage(applied(0, 0, 0, 0))).toBe('Applied the plan.');
  });
});

describe('editing one item', () => {
  it('offers the story types the plan takes', () => {
    expect(STORY_TYPES).toEqual([...LIBRARY_STORY_TYPES]);
  });

  it('starts the form from the item, lists one to a line or a comma apart', () => {
    const story = nth(PLAN.stories, 2);
    expect(formOf('story', story)).toEqual({
      title: 'Format amounts',
      type: 'story',
      points: '',
      priority: 'p2',
      epic: 'E1',
      sprint: '2',
      depends_on: 'S1, PAY-2',
      labels: '',
      description: '',
      criteria: '',
    });
    expect(Object.keys(formOf('obsolete', { id: 'PAY-1', reason: 'r', skip: false }))).toEqual([
      'reason',
    ]);
    for (const kind of ['epic', 'story', 'change', 'obsolete'] as const) {
      expect(EDITABLE[kind]).not.toContain('skip');
    }
  });

  it('sends only what changed, typed as plan.edit takes it', () => {
    const story = nth(PLAN.stories, 0);
    const form = formOf('story', story);
    expect(editOf('story', story, form)).toEqual({});
    expect(
      editOf('story', story, {
        ...form,
        title: '  Parse amounts in cents ',
        points: '5',
        sprint: '',
        epic: '',
        depends_on: 'S3,  PAY-2',
        labels: 'money parsing',
        criteria: '- [ ] a\n\n2. c\n',
      }),
    ).toEqual({
      title: 'Parse amounts in cents',
      points: 5,
      // Emptied, a number or an epic is cleared, which plan.edit takes as null.
      sprint: null,
      epic: null,
      depends_on: ['S3', 'PAY-2'],
      labels: ['money', 'parsing'],
      criteria: ['a', 'c'],
    });
  });

  it('leaves a change’s title and description to the ticket while they are empty', () => {
    const change = nth(plan({ changes: [{ id: 'PAY-2', reason: 'Cents.' }] }).changes, 0);
    const form = formOf('change', change);
    expect(form.title).toBe('');
    expect(editOf('change', change, form)).toEqual({});
    expect(editOf('change', change, { ...form, title: 'Cents', reason: 'Cents, always.' })).toEqual(
      {
        title: 'Cents',
        reason: 'Cents, always.',
      },
    );
  });

  it('leaves out or keeps one item by its name, the rest as they were', () => {
    const marked = plan({
      epics: [{ ref: 'E1', title: 'Money' }],
      stories: [
        { ref: 'S1', title: 'Parse' },
        { ref: 'S2', title: 'Format' },
      ],
      changes: [{ id: 'PAY-2', reason: 'Cents.' }],
      obsolete: [{ id: 'PAY-3', reason: 'Done by S1.' }],
    });
    const skipped = (it: Plan) =>
      [...it.epics, ...it.stories, ...it.changes, ...it.obsolete]
        .filter((item) => item.skip)
        .map((item) => ('ref' in item ? item.ref : item.id));
    expect(skipped(withSkip(marked, 'S2', true))).toEqual(['S2']);
    expect(skipped(withSkip(marked, 'E1', true))).toEqual(['E1']);
    expect(skipped(withSkip(marked, 'PAY-2', true))).toEqual(['PAY-2']);
    expect(skipped(withSkip(withSkip(marked, 'PAY-3', true), 'PAY-3', false))).toEqual([]);
    // The plan it was given is left as it was.
    expect(skipped(marked)).toEqual([]);
  });

  it('names an item by its ref or the ticket it touches', () => {
    expect(itemName('story', nth(PLAN.stories, 0))).toBe('S1');
    expect(itemName('epic', nth(PLAN.epics, 1))).toBe('E2');
    expect(itemName('obsolete', { id: 'PAY-7' })).toBe('PAY-7');
  });

  it('reads labels and refs apart at commas and spaces', () => {
    expect(wordsOf(' a, b  c,,d ')).toEqual(['a', 'b', 'c', 'd']);
    expect(wordsOf('')).toEqual([]);
  });
});

describe('typedCriteria', () => {
  it('takes one criterion a line, without list marks, boxes or blank lines', () => {
    expect(typedCriteria('- [ ] one\n* [x] two\n+ three\n\n4) four\n5. five\n  six  \n')).toEqual([
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
    ]);
    expect(typedCriteria('')).toEqual([]);
    // A dash inside the line is the criterion's own.
    expect(typedCriteria('Totals add up - to the cent')).toEqual(['Totals add up - to the cent']);
  });
});
