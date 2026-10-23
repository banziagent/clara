import { describe, expect, it } from 'vitest';
import type { Sprint } from '../../../web/client/types.js';
import {
  daysBetween,
  shownSprint,
  sizeText,
  sprintCards,
  sprintsInOrder,
  tallyOf,
  timeText,
} from '../../../web/views/sprint/facts.js';
import { card } from './fakes.js';

function sprint(id: string, status: Sprint['status'], extra: Partial<Sprint> = {}): Sprint {
  return {
    id,
    name: `Sprint ${id}`,
    status,
    created: '2026-11-01T09:00:00.000Z',
    body: '',
    ...extra,
  } as Sprint;
}

describe('which sprint shows', () => {
  const sprints = [
    sprint('S1', 'closed'),
    sprint('S2', 'closed'),
    sprint('S3', 'active'),
    sprint('S5', 'planned'),
    sprint('S4', 'planned'),
  ];

  it('lists the active sprint, then planned soonest first, then closed latest first', () => {
    expect(sprintsInOrder(sprints).map((s) => s.id)).toEqual(['S3', 'S4', 'S5', 'S2', 'S1']);
  });

  it('shows the one asked for, and nothing when it does not exist', () => {
    expect(shownSprint(sprints, 'S1')?.id).toBe('S1');
    expect(shownSprint(sprints, 'S9')).toBeUndefined();
  });

  it('shows the active sprint, or the next planned, or the last closed', () => {
    expect(shownSprint(sprints, undefined)?.id).toBe('S3');
    expect(shownSprint(sprints.slice(3), undefined)?.id).toBe('S4');
    expect(shownSprint(sprints.slice(0, 2), undefined)?.id).toBe('S2');
    expect(shownSprint([], undefined)).toBeUndefined();
  });

  it('orders by number, not by text', () => {
    const many = [sprint('S10', 'planned'), sprint('S9', 'planned')];
    expect(sprintsInOrder(many).map((s) => s.id)).toEqual(['S9', 'S10']);
  });
});

describe('time', () => {
  it('counts whole days between dates, across months', () => {
    expect(daysBetween('2026-11-18', '2026-11-27')).toBe(9);
    expect(daysBetween('2026-11-30', '2026-12-01')).toBe(1);
    expect(daysBetween('2026-11-18', '2026-11-18')).toBe(0);
    expect(daysBetween('2026-11-18', '2026-11-16')).toBe(-2);
  });

  it('counts the last day of a running sprint as a day left', () => {
    const running = sprint('S1', 'active', { start: '2026-11-16', end: '2026-11-27' });
    expect(timeText(running, '2026-11-18')).toBe('10 days left');
    expect(timeText(running, '2026-11-26')).toBe('2 days left');
    expect(timeText(running, '2026-11-27')).toBe('Ends today');
    expect(timeText(running, '2026-11-28')).toBe('Ended 1 day ago');
    expect(timeText(running, '2026-11-30')).toBe('Ended 3 days ago');
    expect(timeText(sprint('S1', 'active'), '2026-11-18')).toBe('No end date');
  });

  it('says when a planned sprint starts, and when a closed one closed', () => {
    expect(timeText(sprint('S2', 'planned', { start: '2026-11-30' }), '2026-11-18')).toBe(
      'Starts in 12 days',
    );
    expect(timeText(sprint('S2', 'planned', { start: '2026-11-19' }), '2026-11-18')).toBe(
      'Starts in 1 day',
    );
    expect(timeText(sprint('S2', 'planned', { start: '2026-11-18' }), '2026-11-18')).toBe(
      'Due to start',
    );
    expect(timeText(sprint('S2', 'planned'), '2026-11-18')).toBe('Not started');
    expect(
      timeText(sprint('S1', 'closed', { closed: '2026-11-27T16:00:00.000Z' }), '2026-12-01'),
    ).toBe('Closed on 27 Nov 2026');
    expect(timeText(sprint('S1', 'closed', { end: '2026-11-27' }), '2026-12-01')).toBe(
      'Closed on 27 Nov 2026',
    );
    expect(timeText(sprint('S1', 'closed'), '2026-12-01')).toBe('Closed');
  });
});

describe('the sprint on the board', () => {
  const cards = [
    card('PAY-1', { sprint: 'S1', status: 'done', points: 3, rank: 'a' }),
    card('PAY-2', { sprint: 'S1', status: 'todo', points: 5, rank: 'c' }),
    card('PAY-3', { sprint: 'S2', status: 'todo', points: 8, rank: 'b' }),
    card('PAY-4', { sprint: 'S1', status: 'in_progress', rank: 'b' }),
  ];

  it('lists work to do in board order, then what is done', () => {
    expect(sprintCards(cards, 'S1').map((c) => c.id)).toEqual(['PAY-4', 'PAY-2', 'PAY-1']);
    expect(sprintCards(cards, 'S9')).toEqual([]);
  });

  it('counts tickets and points, and how many are done', () => {
    expect(tallyOf(sprintCards(cards, 'S1'))).toEqual({
      tickets: 3,
      points: 8,
      done: 1,
      pointsDone: 3,
    });
    expect(tallyOf([])).toEqual({ tickets: 0, points: 0, done: 0, pointsDone: 0 });
  });

  it('names a size in tickets, and points when there are any', () => {
    expect(sizeText(4, 16)).toBe('4 tickets, 16 points');
    expect(sizeText(1, 1)).toBe('1 ticket, 1 point');
    expect(sizeText(3, 0)).toBe('3 tickets');
    expect(sizeText(0, 0)).toBe('0 tickets');
  });
});
