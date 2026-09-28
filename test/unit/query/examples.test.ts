import { describe, expect, it } from 'vitest';
import { BOARD, context, matching, parsed, running } from './board.js';

/** The four example lines of the brief (D3), run against the hand-built board. */
describe('the examples in the brief', () => {
  it('line 1: lists, a wildcard, a negation, a comparison and the active sprint', () => {
    const line = 'status:todo,in_progress assignee:agent:* -label:wontfix points>=3 sprint:active';
    // todo or in progress: 1 2 3 8. Held by an agent: 1 2 3. Not wontfix: 1 2. Both have 3+ points
    // and are in S2, the active sprint.
    expect(matching(line)).toEqual([1, 2]);
  });

  it('line 2: each flag and presence test does what its name says', () => {
    const given = context({
      isReady: (one) => one.id === 'GEN-1' || one.id === 'GEN-3',
      isStale: (one) => one.id === 'GEN-5',
    });
    expect(matching('is:ready', BOARD, given)).toEqual([1, 3]);
    expect(matching('is:blocked', BOARD, given)).toEqual([5]);
    expect(matching('is:stale', BOARD, given)).toEqual([5]);
    expect(matching('is:mine', BOARD, given)).toEqual([6, 8]);
    expect(matching('has:deps', BOARD, given)).toEqual([2, 5]);
    expect(matching('no:assignee', BOARD, given)).toEqual([4, 7]);
  });

  it('line 2 as one query is six terms that no ticket can meet together', () => {
    const line = 'is:ready   is:blocked   is:stale   is:mine   has:deps   no:assignee';
    const filter = parsed(line).filter;
    expect(filter?.kind === 'and' && filter.children.length).toBe(6);
    // Nothing is held by the asker and unassigned at once.
    expect(matching(line, BOARD, context({ isReady: () => true, isStale: () => true }))).toEqual(
      [],
    );
  });

  it('line 3: an epic, a type, a priority range, an age, a date and quoted text', () => {
    const line = 'epic:GEN-4 type:bug priority<=p1 updated<7d due<2026-12-01 text:"login form"';
    // In the epic: 1 2 5 8. Bugs: 1 5 8. p0 or p1: 1 8. Both changed this week.
    // Due before 1 December: 1 (8 is due on the 5th).
    expect(matching(line)).toEqual([1]);
  });

  it('line 4: a group of alternatives, then a sort and a limit', () => {
    const line = '(type:bug or label:urgent) sort:-priority,rank limit:20';
    // Bugs 1 5 8, urgent 1 6. "-priority" reverses the order, so p3 comes first.
    expect(running(line)).toEqual([5, 6, 8, 1]);
    expect(parsed(line).limit).toBe(20);
  });
});
