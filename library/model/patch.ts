/**
 * The board as a page holds it, and what changes it. The server reads the whole board with
 * `board.get`, then sends each open page a patch when it changes (`server/live.ts`); the page
 * applies the patch with the same code that made it, so the two can never disagree about what
 * a patch means.
 *
 * Nothing here touches storage, so the web app's bundle can carry it.
 */
import type { z } from 'zod';
import type { boardGet, Card } from '../ops/board.js';
import { ticketNumber } from './ids.js';
import type { Event } from './types.js';

/** The whole board, as `board.get` gives it. */
export type BoardValue = z.output<typeof boardGet.output>;

/** What changed between two readings of the board. */
export interface Patch {
  /** The version this patch applies to. */
  from: string;
  to: string;
  /** Cards that are new or differ, whole. */
  tickets: Card[];
  /** Ids of cards that left the board: archived, or renumbered by `clara doctor`. */
  removed: string[];
  config?: BoardValue['config'];
  sprints?: BoardValue['sprints'];
  releases?: BoardValue['releases'];
  agents?: BoardValue['agents'];
  views?: BoardValue['views'];
  problems?: BoardValue['problems'];
  /** What happened since the last patch, oldest first. */
  events: Event[];
}

/** The parts of the board a patch sends whole when they change. */
export const BOARD_PARTS = [
  'config',
  'sprints',
  'releases',
  'agents',
  'views',
  'problems',
] as const;

/** Cards in board order: by rank, then by number for equal ranks, as `compareRank` orders tickets. */
export function compareCards(a: Card, b: Card): number {
  if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1;
  return ticketNumber(a.id) - ticketNumber(b.id);
}

/** The patch that takes a page from `before` to `after`. */
export function diffBoards(
  before: BoardValue | undefined,
  after: BoardValue,
  events: Event[] = [],
): Patch {
  const patch: Patch = {
    from: before?.version ?? '',
    to: after.version,
    tickets: [],
    removed: [],
    events,
  };
  const old = new Map(before?.tickets.map((card) => [card.id, JSON.stringify(card)]));
  for (const card of after.tickets) {
    if (old.get(card.id) !== JSON.stringify(card)) patch.tickets.push(card);
  }
  const now = new Set(after.tickets.map((card) => card.id));
  for (const id of old.keys()) if (!now.has(id)) patch.removed.push(id);
  for (const part of BOARD_PARTS) {
    if (JSON.stringify(before?.[part]) !== JSON.stringify(after[part])) {
      Object.assign(patch, { [part]: after[part] });
    }
  }
  return patch;
}

/** Whether a patch would change nothing on a page. */
export function isEmptyPatch(patch: Patch): boolean {
  return (
    patch.from === patch.to &&
    patch.tickets.length === 0 &&
    patch.removed.length === 0 &&
    patch.events.length === 0 &&
    BOARD_PARTS.every((part) => patch[part] === undefined)
  );
}

/**
 * The board after a patch, or `undefined` when the patch was made for another version: the
 * page missed a change, and must fetch the whole board again rather than guess.
 */
export function applyPatch(board: BoardValue, patch: Patch): BoardValue | undefined {
  if (patch.from !== board.version) return undefined;
  const cards = new Map(board.tickets.map((card) => [card.id, card]));
  for (const id of patch.removed) cards.delete(id);
  for (const card of patch.tickets) cards.set(card.id, card);
  const next: BoardValue = {
    ...board,
    version: patch.to,
    tickets: [...cards.values()].sort(compareCards),
  };
  for (const part of BOARD_PARTS) {
    if (patch[part] !== undefined) Object.assign(next, { [part]: patch[part] });
  }
  return next;
}
