/**
 * Rule 10. An epic is not work in itself: it cannot be claimed, its progress is the
 * progress of the tickets inside it, it is done when all of them are, and it reopens when
 * one of them does.
 */
import type { Status, Ticket } from '../model/types.js';

/** The tickets inside an epic. Pass live and archived tickets alike. */
export function epicChildren(epicId: string, tickets: Iterable<Ticket>): Ticket[] {
  const children: Ticket[] = [];
  for (const ticket of tickets) if (ticket.epic === epicId) children.push(ticket);
  return children;
}

export interface EpicProgress {
  total: number;
  done: number;
  points: number;
  points_done: number;
  /** 0 to 100, by tickets. An epic with no tickets is at 0. */
  percent: number;
}

export function epicProgress(children: readonly Ticket[]): EpicProgress {
  let done = 0;
  let points = 0;
  let pointsDone = 0;
  for (const child of children) {
    points += child.points ?? 0;
    if (child.status === 'done') {
      done += 1;
      pointsDone += child.points ?? 0;
    }
  }
  const total = children.length;
  return {
    total,
    done,
    points,
    points_done: pointsDone,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

/**
 * The status an epic should move to, given its tickets: `done` when every one is done,
 * back to `in_progress` when it was done and one reopened. Nothing when it is where it
 * should be, or has no tickets yet.
 */
export function epicTarget(epic: Ticket, children: readonly Ticket[]): Status | undefined {
  if (children.length === 0) return undefined;
  const allDone = children.every((child) => child.status === 'done');
  if (allDone) return epic.status === 'done' ? undefined : 'done';
  return epic.status === 'done' ? 'in_progress' : undefined;
}
