/**
 * A plan's shape and what stops it from being applied (D10, D-120). Every problem is a
 * sentence that says what to change, so an agent can fix its own proposal and a person can
 * fix one in review.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type Plan,
  type PlanBoard,
  type PlanContent,
  planContentShape,
  planProblems,
  planRefSchema,
  planSchema,
  resolve,
  serializePlan,
  storyOrder,
} from '../../../library/model/plan.js';
import type { Ticket } from '../../../library/model/types.js';
import { makeTicket } from '../../helpers/factory.js';

const content = z.strictObject(planContentShape);

/** A plan from what an agent would send, with every default filled in. */
function plan(input: Record<string, unknown>): PlanContent {
  return content.parse({ summary: 'Builds sign-in first, then the account page.', ...input });
}

/** The board a plan is checked against: these tickets, by id or by number. */
function board(tickets: Ticket[] = [], archived: string[] = []): PlanBoard {
  return {
    find(pointer) {
      const id = /^[0-9]+$/.test(pointer) ? `GEN-${pointer}` : pointer.toUpperCase();
      const ticket = tickets.find((each) => each.id === id);
      return ticket === undefined ? undefined : { ticket, archived: archived.includes(id) };
    },
  };
}

const SIGN_IN = makeTicket({ id: 'GEN-1', type: 'epic', title: 'Sign-in' });
const SESSIONS = makeTicket({ id: 'GEN-2', title: 'Keep people signed in' });
const OLD = makeTicket({ id: 'GEN-3', type: 'epic', title: 'Passwords' });

describe('plan refs', () => {
  it('are short names that can never be taken for a ticket id', () => {
    for (const ref of ['E1', 'S3', 'magic-links', 'sign_in']) {
      expect(planRefSchema.safeParse(ref).success, ref).toBe(true);
    }
    for (const ref of ['GEN-12', 'gen-12', 'A-1', '1', '-x', '', 'x'.repeat(41), 'a b']) {
      expect(planRefSchema.safeParse(ref).success, ref).toBe(false);
    }
  });
});

describe('resolve', () => {
  it('finds the plan item first, in any case, then the ticket on the board', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [{ ref: 'S1', title: 'Show the account page' }],
    });
    const b = board([SIGN_IN]);
    expect(resolve(p, b, 'e1')).toMatchObject({ kind: 'epic', item: { ref: 'E1' } });
    expect(resolve(p, b, 'S1')).toMatchObject({ kind: 'story', item: { ref: 'S1' } });
    expect(resolve(p, b, 'gen-1')).toMatchObject({ kind: 'ticket', ticket: { id: 'GEN-1' } });
    expect(resolve(p, b, '1')).toMatchObject({ kind: 'ticket', ticket: { id: 'GEN-1' } });
    expect(resolve(p, b, 'S9')).toBeUndefined();
    expect(resolve(p, b, 'GEN-9')).toBeUndefined();
  });
});

describe('planProblems', () => {
  it('is empty for a plan that can be applied as it stands', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [
        { ref: 'S1', title: 'Show the account page', epic: 'E1', sprint: 1 },
        { ref: 'S2', title: 'Change the email', epic: 'E1', depends_on: ['S1', 'GEN-2'] },
        { ref: 'S3', title: 'Sign in with a link', epic: 'GEN-1' },
      ],
      sprints: [{ name: 'Accounts', goal: 'People see their account.' }],
      changes: [{ id: 'GEN-2', points: 3, reason: 'Sized from the idea.' }],
      obsolete: [{ id: 'GEN-3', reason: 'The idea signs in with links now.' }],
    });
    expect(planProblems(p, board([SIGN_IN, SESSIONS, OLD]))).toEqual([]);
  });

  it('refuses a plan with nothing in it, or with everything left out', () => {
    expect(planProblems(plan({}), board())).toEqual([
      'The plan proposes no epics, stories, changes or obsolete tickets.',
    ]);
    const skipped = plan({ stories: [{ ref: 'S1', title: 'Show the account page', skip: true }] });
    expect(planProblems(skipped, board())).toEqual([
      'Every item in the plan is left out, so applying it would change nothing.',
    ]);
  });

  it('names two items with one ref, whatever their case', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [{ ref: 'e1', title: 'Show the account page' }],
    });
    expect(planProblems(p, board())).toContain('Two items are called e1; give each its own ref.');
  });

  it('says what is wrong with the epic a story is under', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts', skip: true }],
      stories: [
        { ref: 'S1', title: 'One', epic: 'E9' },
        { ref: 'S2', title: 'Two', epic: 'S1' },
        { ref: 'S3', title: 'Three', epic: 'E1' },
        { ref: 'S4', title: 'Four', epic: 'GEN-2' },
        { ref: 'S5', title: 'Five', epic: 'GEN-4' },
        { ref: 'S6', title: 'Six', epic: 'GEN-3' },
      ],
      obsolete: [{ id: 'GEN-3', reason: 'The idea signs in with links now.' }],
    });
    const archived = makeTicket({ id: 'GEN-4', type: 'epic', title: 'Billing' });
    expect(planProblems(p, board([SIGN_IN, SESSIONS, OLD, archived], ['GEN-4']))).toEqual([
      'S1 is under E9, which is neither in the plan nor on the board.',
      'S2 is under S1, which is a story, not an epic.',
      'S3 is under E1, which is left out. Keep E1, or move S3 out of it.',
      'S4 is under GEN-2, which is a story, not an epic.',
      'S5 is under GEN-4, which is archived.',
      'S6 is under GEN-3, which the plan marks obsolete.',
    ]);
  });

  it('says what is wrong with the ticket a story from a split is part of', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [
        { ref: 'S1', title: 'One', parent: 'GEN-2' },
        { ref: 'S2', title: 'Two', parent: 'GEN-9' },
        { ref: 'S3', title: 'Three', parent: 'E1' },
        { ref: 'S4', title: 'Four', parent: 'GEN-4' },
        { ref: 'S5', title: 'Five', parent: '3' },
      ],
      obsolete: [{ id: 'GEN-3', reason: 'The idea signs in with links now.' }],
    });
    const archived = makeTicket({ id: 'GEN-4', title: 'Remember the device' });
    expect(planProblems(p, board([SIGN_IN, SESSIONS, OLD, archived], ['GEN-4']))).toEqual([
      'S2 is part of GEN-9, which is not a ticket on the board.',
      'S3 is part of E1, which is in the plan; a story can be part of a ticket on the board only.',
      'S4 is part of GEN-4, which is archived.',
      'S5 is part of GEN-3, which the plan marks obsolete.',
    ]);
  });

  it('says what is wrong with what a story waits for', () => {
    const p = plan({
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [
        { ref: 'S1', title: 'One', depends_on: ['S9', 'E1', 'S1'] },
        { ref: 'S2', title: 'Two', skip: true },
        { ref: 'S3', title: 'Three', depends_on: ['S2', 'GEN-2'] },
      ],
      obsolete: [{ id: 'GEN-2', reason: 'Sessions come with the links.' }],
    });
    expect(planProblems(p, board([SESSIONS]))).toEqual([
      'S1 waits for S9, which is neither in the plan nor on the board.',
      'S1 waits for E1, an epic; a story waits for other stories.',
      'S1 waits for itself.',
      'S3 waits for S2, which is left out. Keep S2, or take it out of what S3 waits for.',
      'S3 waits for GEN-2, which the plan marks obsolete.',
    ]);
  });

  it('finds stories that wait for each other in a circle, and names it', () => {
    const p = plan({
      stories: [
        { ref: 'S1', title: 'One' },
        { ref: 'S2', title: 'Two', depends_on: ['S4'] },
        { ref: 'S3', title: 'Three', depends_on: ['S2'] },
        { ref: 'S4', title: 'Four', depends_on: ['S3', 'S1'] },
      ],
    });
    expect(planProblems(p, board())).toEqual([
      'The stories wait for each other in a circle: S2 → S4 → S3 → S2.',
    ]);
    // Leaving one out breaks the circle, but what still waits for it is named.
    const broken = { ...p, stories: p.stories.map((s) => ({ ...s, skip: s.ref === 'S3' })) };
    expect(planProblems(broken, board())).toEqual([
      'S4 waits for S3, which is left out. Keep S3, or take it out of what S4 waits for.',
    ]);
  });

  it('holds stories to the sprints the plan suggests', () => {
    const one = plan({
      stories: [{ ref: 'S1', title: 'One', sprint: 2 }],
      sprints: [{ name: 'Sprint 1' }],
    });
    expect(planProblems(one, board())).toEqual([
      'S1 is in sprint 2, but the plan suggests one sprint.',
    ]);
    const none = plan({ stories: [{ ref: 'S1', title: 'One', sprint: 1 }] });
    expect(planProblems(none, board())).toEqual([
      'S1 is in sprint 1, but the plan suggests no sprints.',
    ]);
  });

  it('checks the tickets it changes and archives are there, once, and changed', () => {
    const p = plan({
      changes: [
        { id: 'GEN-2', reason: 'Nothing to say.' },
        { id: 'GEN-9', points: 2, reason: 'Sized.' },
        { id: 'GEN-4', points: 2, reason: 'Sized.' },
      ],
      obsolete: [{ id: 'GEN-2', reason: 'Gone.' }],
    });
    const archived = makeTicket({ id: 'GEN-4', title: 'Billing' });
    expect(planProblems(p, board([SESSIONS, archived], ['GEN-4']))).toEqual([
      'GEN-9 is not on the board.',
      'GEN-4 is archived already.',
      'The plan names GEN-2 twice; change it once, or mark it obsolete.',
      'The change to GEN-2 changes nothing.',
    ]);
  });

  it('leaves out of its checks the items a person left out', () => {
    const p = plan({
      stories: [
        { ref: 'S1', title: 'One' },
        { ref: 'S2', title: 'Two', epic: 'E9', depends_on: ['S9'], sprint: 4, skip: true },
      ],
      changes: [{ id: 'GEN-9', points: 2, reason: 'Sized.', skip: true }],
    });
    expect(planProblems(p, board())).toEqual([]);
  });
});

describe('storyOrder', () => {
  it('puts each kept story after the plan stories it waits for, and keeps the rest in order', () => {
    const p = plan({
      stories: [
        { ref: 'S1', title: 'One', depends_on: ['S3'] },
        { ref: 'S2', title: 'Two' },
        { ref: 'S3', title: 'Three', depends_on: ['S4', 'GEN-2'] },
        { ref: 'S4', title: 'Four' },
        { ref: 'S5', title: 'Five', skip: true },
      ],
    });
    expect(storyOrder(p, board([SESSIONS])).map((story) => story.ref)).toEqual([
      'S4',
      'S3',
      'S1',
      'S2',
    ]);
  });
});

describe('serializePlan', () => {
  it('leaves defaults out and reads back as the same plan', () => {
    const full: Plan = planSchema.parse({
      v: 1,
      id: '01J9ZK3V0QF3M7S9W2X4Y6Z8A0',
      status: 'review',
      created: '2026-11-19T10:00:00Z',
      by: 'agent:claude',
      ...plan({
        epics: [{ ref: 'E1', title: 'Accounts' }],
        stories: [{ ref: 'S1', title: 'Show the account page', epic: 'E1', points: 2 }],
      }),
    });
    const text = serializePlan(full);
    expect(JSON.parse(text)).toEqual({
      v: 1,
      id: '01J9ZK3V0QF3M7S9W2X4Y6Z8A0',
      status: 'review',
      created: '2026-11-19T10:00:00Z',
      by: 'agent:claude',
      summary: 'Builds sign-in first, then the account page.',
      epics: [{ ref: 'E1', title: 'Accounts' }],
      stories: [
        {
          ref: 'S1',
          title: 'Show the account page',
          type: 'story',
          points: 2,
          priority: 'p2',
          epic: 'E1',
        },
      ],
      sprints: [],
      changes: [],
      obsolete: [],
      risks: [],
      questions: [],
    });
    expect(planSchema.parse(JSON.parse(text))).toEqual(full);
    expect(text.endsWith('}\n')).toBe(true);
  });
});
