/**
 * A board in memory: everything `.clara` holds except the log, which is read only when an
 * operation needs history. A board is a snapshot. Operations never change one; they read it,
 * decide, and commit new files.
 */
import type { AgentProfile, Config, FileProblem, Release, Sprint, Ticket, View } from './types.js';

export interface Board {
  /** The storage version this snapshot was read at. */
  version: string;
  config: Config;
  /** Live tickets by id. */
  tickets: ReadonlyMap<string, Ticket>;
  /**
   * Archived tickets by id. They still count as history, and a done one as a finished
   * dependency; one archived unfinished keeps the tickets that depend on it waiting.
   */
  archived: ReadonlyMap<string, Ticket>;
  sprints: ReadonlyMap<string, Sprint>;
  releases: ReadonlyMap<string, Release>;
  agents: ReadonlyMap<string, AgentProfile>;
  views: ReadonlyMap<string, View>;
  /** Files that could not be read. The rest of the board still loads. */
  problems: readonly FileProblem[];
  /** The storage tag of every file that was read, by path. */
  tags: ReadonlyMap<string, string>;
}

/** Finds a ticket by id, live or archived. */
export type TicketLookup = (id: string) => Ticket | undefined;

export function lookupIn(board: Pick<Board, 'tickets' | 'archived'>): TicketLookup {
  return (id) => board.tickets.get(id) ?? board.archived.get(id);
}

/** The sprint that is running, if one is. */
export function activeSprintOf(sprints: Iterable<Sprint>): Sprint | undefined {
  for (const sprint of sprints) if (sprint.status === 'active') return sprint;
  return undefined;
}
