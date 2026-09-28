import { describe, expect, it } from 'vitest';
import type { ClaraError } from '../../../library/errors.js';
import { activeSprintOf } from '../../../library/model/board.js';
import { epicChildren, epicProgress, epicTarget } from '../../../library/rules/epics.js';
import { mentions, mentionsIn } from '../../../library/rules/mentions.js';
import {
  checkSprintClose,
  checkSprintStart,
  sprintCommitment,
  sprintReport,
  sprintResult,
  sprintTickets,
} from '../../../library/rules/sprints.js';
import { makeSprint, makeTicket } from '../../helpers/factory.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('Expected a refusal.');
}

describe('rule 10: epics', () => {
  const epic = makeTicket({ id: 'GEN-1', type: 'epic', status: 'in_progress' });
  const children = [
    makeTicket({ id: 'GEN-2', epic: 'GEN-1', status: 'done', points: 3 }),
    makeTicket({ id: 'GEN-3', epic: 'GEN-1', status: 'in_progress', points: 5 }),
    makeTicket({ id: 'GEN-4', epic: 'GEN-1', status: 'done' }),
  ];
  const others = [makeTicket({ id: 'GEN-5', epic: 'GEN-9' }), makeTicket({ id: 'GEN-6' })];

  it('finds the tickets inside an epic', () => {
    expect(epicChildren('GEN-1', [...others, ...children]).map((ticket) => ticket.id)).toEqual([
      'GEN-2',
      'GEN-3',
      'GEN-4',
    ]);
  });

  it('derives progress from its tickets', () => {
    expect(epicProgress(children)).toEqual({
      total: 3,
      done: 2,
      points: 8,
      points_done: 3,
      percent: 67,
    });
    expect(epicProgress([])).toEqual({ total: 0, done: 0, points: 0, points_done: 0, percent: 0 });
  });

  it('is done when all its tickets are done', () => {
    const finished = children.map((child) => ({ ...child, status: 'done' as const }));
    expect(epicTarget(epic, finished)).toBe('done');
    expect(epicTarget({ ...epic, status: 'done' }, finished)).toBeUndefined();
  });

  it('reopens when one of its tickets reopens', () => {
    expect(epicTarget({ ...epic, status: 'done' }, children)).toBe('in_progress');
  });

  it('stays where it is while work goes on, and while it has no tickets', () => {
    expect(epicTarget(epic, children)).toBeUndefined();
    expect(epicTarget(epic, [])).toBeUndefined();
    expect(epicTarget({ ...epic, status: 'done' }, [])).toBeUndefined();
  });
});

describe('rule 11: sprints', () => {
  const members = [
    makeTicket({ id: 'GEN-10', sprint: 'S1', status: 'done', points: 3, title: 'Session cookie' }),
    makeTicket({
      id: 'GEN-2',
      sprint: 'S1',
      status: 'in_progress',
      points: 5,
      title: 'Sign-in form',
    }),
    makeTicket({ id: 'GEN-3', sprint: 'S1', status: 'todo', title: 'Rate limit sign-in' }),
    makeTicket({ id: 'GEN-4', sprint: 'S1', status: 'done', points: 1, title: 'Sign-out' }),
  ];
  const all = [
    ...members,
    makeTicket({ id: 'GEN-5', sprint: 'S2' }),
    makeTicket({ id: 'GEN-6', sprint: 'S1', type: 'epic' }),
    makeTicket({ id: 'GEN-7' }),
  ];
  const inSprint = sprintTickets('S1', all);

  it('lists the work in a sprint by number, without epics', () => {
    expect(inSprint.map((ticket) => ticket.id)).toEqual(['GEN-2', 'GEN-3', 'GEN-4', 'GEN-10']);
  });

  it('finds the active sprint', () => {
    const active = makeSprint({ id: 'S2', status: 'active' });
    expect(activeSprintOf([makeSprint(), active])).toBe(active);
    expect(
      activeSprintOf([makeSprint(), makeSprint({ id: 'S3', status: 'closed' })]),
    ).toBeUndefined();
  });

  it('starts a planned sprint when none is running', () => {
    expect(() => checkSprintStart(makeSprint(), [makeSprint()])).not.toThrow();
  });

  it('refuses to start a second sprint', () => {
    const running = makeSprint({ id: 'S1', name: 'Sign-in', status: 'active' });
    const error = caught(() => checkSprintStart(makeSprint({ id: 'S2' }), [running]));
    expect(error.code).toBe('SPRINT_ACTIVE_EXISTS');
    expect(error.message).toBe('S1 "Sign-in" is still active.');
    expect(error.hint).toContain('clara sprint close S1');
    expect(error.exitCode).toBe(3);
  });

  it('refuses to start a sprint that is running or closed', () => {
    const running = caught(() => checkSprintStart(makeSprint({ status: 'active' }), []));
    expect(running.code).toBe('SPRINT_STATUS');
    expect(running.hint).toBe('It is already running.');
    const closed = caught(() => checkSprintStart(makeSprint({ status: 'closed' }), []));
    expect(closed.hint).toContain('clara sprint create');
  });

  it('closes only the active sprint', () => {
    expect(() => checkSprintClose(makeSprint({ status: 'active' }))).not.toThrow();
    const planned = caught(() => checkSprintClose(makeSprint()));
    expect(planned.code).toBe('SPRINT_STATUS');
    expect(planned.hint).toContain('clara sprint start S1');
    expect(caught(() => checkSprintClose(makeSprint({ status: 'closed' }))).hint).toBe(
      'It is already closed.',
    );
  });

  it('records the commitment at the start: what is not done yet', () => {
    expect(sprintCommitment(inSprint)).toEqual({ tickets: ['GEN-2', 'GEN-3'], points: 5 });
    expect(sprintCommitment([])).toEqual({ tickets: [], points: 0 });
  });

  it('records what was done and what goes back at the close', () => {
    expect(sprintResult(inSprint)).toEqual({
      done: ['GEN-4', 'GEN-10'],
      points: 4,
      returned: ['GEN-2', 'GEN-3'],
    });
  });

  it('writes a short report', () => {
    const sprint = makeSprint({
      status: 'active',
      commitment: { tickets: ['GEN-2', 'GEN-3', 'GEN-4'], points: 6 },
    });
    expect(sprintReport(sprint, inSprint, '2026-11-30')).toBe(
      [
        'Closed on 2026-11-30. 2 of 4 tickets done, 4 of 9 points.',
        '',
        'Committed to 3 tickets and 6 points at the start; 1 of those were finished. 1 ticket joined after the start.',
        '',
        '**Done**',
        '',
        '- GEN-4 Sign-out (1)',
        '- GEN-10 Session cookie (3)',
        '',
        '**Returned to the backlog**',
        '',
        '- GEN-2 Sign-in form (5)',
        '- GEN-3 Rate limit sign-in',
      ].join('\n'),
    );
  });

  it('says where unfinished work went when it carries over, and copes with an empty sprint', () => {
    const carried = sprintReport(makeSprint(), inSprint.slice(0, 1), '2026-11-30', 'S2');
    expect(carried).toBe(
      [
        'Closed on 2026-11-30. 0 of 1 ticket done, 0 of 5 points.',
        '',
        '**Carried over to S2**',
        '',
        '- GEN-2 Sign-in form (5)',
      ].join('\n'),
    );
    expect(sprintReport(makeSprint(), [], '2026-11-30')).toBe(
      'Closed on 2026-11-30. 0 of 0 tickets done, 0 of 0 points.',
    );
  });
});

describe('rule 13: mentions', () => {
  it('finds each person and agent a text names, once, in order', () => {
    expect(
      mentionsIn('@sherwin can you check? cc @agent:claude and (@bharat), again @sherwin.'),
    ).toEqual(['sherwin', 'agent:claude', 'bharat']);
  });

  it('reads a name at the end of a sentence without its full stop', () => {
    expect(mentionsIn('Ask @zoë.')).toEqual(['zoë']);
    expect(mentionsIn('Thanks @bharat-')).toEqual(['bharat']);
    expect(mentionsIn('Line one\n@first.last, see above')).toEqual(['first.last']);
  });

  it('ignores e-mail addresses, package names and bare at signs', () => {
    expect(mentionsIn('mail hello@example.com')).toEqual([]);
    expect(mentionsIn('install @types/node and @scope/pkg')).toEqual([]);
    expect(mentionsIn('a @ b, @@double, @ and @.')).toEqual([]);
    expect(mentionsIn('')).toEqual([]);
  });

  it('ignores names that are not valid actors', () => {
    expect(mentionsIn('@system and @agent and @agent:Bad..name')).toEqual([]);
    expect(mentionsIn(`@${'a'.repeat(60)}`)).toEqual([]);
  });

  it('answers whether a text mentions someone', () => {
    expect(mentions('over to @agent:codex', 'agent:codex')).toBe(true);
    expect(mentions('over to @agent:codex', 'codex')).toBe(false);
  });
});
