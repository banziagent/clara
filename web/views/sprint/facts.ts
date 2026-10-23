/**
 * What the sprint view says about a sprint in words and counts, apart from the page so it is
 * tested without one.
 */

import { sprintNumber } from '../../../library/model/ids.js';
import { compareCards } from '../../../library/model/patch.js';
import type { Card, Sprint } from '../../client/types.js';
import { plural, shortDate } from '../../lib/format.js';

const DAY = 24 * 60 * 60 * 1000;
const STATE_ORDER = { active: 0, planned: 1, closed: 2 } as const;

/**
 * The sprints as the switcher lists them: the active one, then those planned, soonest first,
 * then those closed, latest first.
 */
export function sprintsInOrder(sprints: readonly Sprint[]): Sprint[] {
  return [...sprints].sort((a, b) => {
    const state = STATE_ORDER[a.status] - STATE_ORDER[b.status];
    if (state !== 0) return state;
    const order = sprintNumber(a.id) - sprintNumber(b.id);
    return a.status === 'closed' ? -order : order;
  });
}

/**
 * The sprint the view shows: the one asked for, or else the active one, the next planned or
 * the last closed. `undefined` when the one asked for does not exist, or there are none.
 */
export function shownSprint(
  sprints: readonly Sprint[],
  wanted: string | undefined,
): Sprint | undefined {
  if (wanted !== undefined) return sprints.find((sprint) => sprint.id === wanted);
  return sprintsInOrder(sprints)[0];
}

/** Whole days from one `YYYY-MM-DD` date to another, counted in UTC. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY,
  );
}

/** Where the sprint is in time, in a few words. `today` is `YYYY-MM-DD` in UTC. */
export function timeText(sprint: Sprint, today: string): string {
  if (sprint.status === 'closed') {
    const closed = sprint.closed ?? sprint.end;
    return closed === undefined ? 'Closed' : `Closed on ${shortDate(closed)}`;
  }
  if (sprint.status === 'planned') {
    if (sprint.start === undefined) return 'Not started';
    const wait = daysBetween(today, sprint.start);
    if (wait > 0) return `Starts in ${plural(wait, 'day')}`;
    return 'Due to start';
  }
  if (sprint.end === undefined) return 'No end date';
  // The last day counts as a day left until it is over.
  const left = daysBetween(today, sprint.end) + 1;
  if (left > 1) return `${plural(left, 'day')} left`;
  if (left === 1) return 'Ends today';
  return `Ended ${plural(1 - left, 'day')} ago`;
}

export interface Tally {
  tickets: number;
  points: number;
  done: number;
  pointsDone: number;
}

/** The sprint's tickets on the board, what is still to do first, then what is done. */
export function sprintCards(cards: readonly Card[], id: string): Card[] {
  const mine = cards.filter((card) => card.sprint === id);
  const open = mine.filter((card) => card.status !== 'done');
  const done = mine.filter((card) => card.status === 'done');
  return [...open.sort(compareCards), ...done.sort(compareCards)];
}

export function tallyOf(cards: readonly Card[]): Tally {
  const tally: Tally = { tickets: 0, points: 0, done: 0, pointsDone: 0 };
  for (const card of cards) {
    tally.tickets += 1;
    tally.points += card.points ?? 0;
    if (card.status === 'done') {
      tally.done += 1;
      tally.pointsDone += card.points ?? 0;
    }
  }
  return tally;
}

/** "4 tickets, 16 points", or only the tickets when none is estimated. */
export function sizeText(tickets: number, points: number): string {
  const count = plural(tickets, 'ticket');
  return points > 0 ? `${count}, ${plural(points, 'point')}` : count;
}
