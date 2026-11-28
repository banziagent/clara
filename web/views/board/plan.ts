/**
 * The board's arithmetic, apart from the page so it can be tested alone: which lane and
 * column each card sits in, what a drop asks the board to do, where a card carried by the
 * keyboard goes next, and which card the keyboard visits after the focused one.
 */
import { rankBetween } from '../../../library/rules/rank.js';
import type { Card } from '../../client/types.js';
import {
  actorName,
  isAgent,
  PRIORITIES,
  priorityLabel,
  STATUSES,
  type Status,
} from '../../lib/format.js';

export const GROUPINGS = ['none', 'epic', 'assignee', 'priority'] as const;
export type Grouping = (typeof GROUPINGS)[number];

export function groupingOf(value: string | undefined): Grouping {
  return (GROUPINGS as readonly string[]).includes(value ?? '') ? (value as Grouping) : 'none';
}

/**
 * The lanes worth offering for these cards: by epic when there is an epic, and by holder or
 * priority when the cards differ in it. The grouping in use is always offered, so the select
 * can leave it. With nothing but `none`, the board shows no Lanes select at all.
 */
export function groupingsFor(cards: readonly Card[], current: Grouping = 'none'): Grouping[] {
  const work = cards.filter((card) => card.type !== 'epic');
  const differ = (value: (card: Card) => string | null) =>
    new Set(work.map((card) => value(card))).size > 1;
  const useful: Record<Grouping, boolean> = {
    none: true,
    epic: cards.some((card) => card.type === 'epic'),
    assignee: differ((card) => card.assignee ?? null),
    priority: differ((card) => card.priority),
  };
  return GROUPINGS.filter((value) => useful[value] || value === current);
}

export interface Lane {
  /** Unique among the lanes; `value` with a prefix, since `null` is a lane too. */
  key: string;
  title: string;
  /** What a card in this lane has: the epic, the holder or the priority; `null` for none. */
  value: string | null;
  columns: Record<Status, Card[]>;
  count: number;
}

function emptyColumns(): Record<Status, Card[]> {
  return Object.fromEntries(STATUSES.map((status) => [status, []])) as unknown as Record<
    Status,
    Card[]
  >;
}

function laneValue(card: Card, grouping: Grouping): string | null {
  switch (grouping) {
    case 'epic':
      return card.epic ?? null;
    case 'assignee':
      return card.assignee ?? null;
    case 'priority':
      return card.priority;
    default:
      return null;
  }
}

/**
 * The lanes, each with a column per status, cards in the order given. Grouped by epic, the
 * epics are the lanes' titles rather than cards; grouped by priority, every priority has a
 * lane so a card can be dropped into an empty one.
 */
export function lanesOf(
  cards: readonly Card[],
  grouping: Grouping,
  all: readonly Card[] = cards,
): Lane[] {
  const lanes = new Map<string | null, Lane>();
  const lane = (value: string | null, title: string) => {
    let found = lanes.get(value);
    if (found === undefined) {
      found = { key: `lane-${value ?? 'none'}`, title, value, columns: emptyColumns(), count: 0 };
      lanes.set(value, found);
    }
    return found;
  };
  if (grouping === 'none') lane(null, 'All tickets');
  if (grouping === 'priority')
    for (const priority of PRIORITIES) lane(priority, priorityLabel(priority));
  const titles = new Map(all.map((card) => [card.id, card.title]));
  for (const card of cards) {
    if (grouping === 'epic' && card.type === 'epic') continue;
    const value = laneValue(card, grouping);
    const title =
      value === null
        ? grouping === 'epic'
          ? 'No epic'
          : grouping === 'assignee'
            ? 'Unassigned'
            : 'All tickets'
        : grouping === 'epic'
          ? `${value} ${titles.get(value) ?? ''}`.trim()
          : grouping === 'assignee'
            ? actorName(value)
            : priorityLabel(value);
    const found = lane(value, title);
    found.columns[card.status].push(card);
    found.count++;
  }
  const order = [...lanes.values()];
  if (grouping === 'epic') {
    const rank = new Map(all.map((card, index) => [card.id, index]));
    order.sort((a, b) => place(a.value, rank) - place(b.value, rank));
  } else if (grouping === 'assignee') {
    order.sort(
      (a, b) => holderOrder(a.value) - holderOrder(b.value) || a.title.localeCompare(b.title),
    );
  }
  return order;
}

function place(value: string | null, rank: Map<string, number>): number {
  return value === null ? Number.POSITIVE_INFINITY : (rank.get(value) ?? Number.MAX_SAFE_INTEGER);
}

/** People, then agents, then the unassigned. */
function holderOrder(value: string | null): number {
  if (value === null) return 2;
  return isAgent(value) ? 1 : 0;
}

// --- dropping --------------------------------------------------------------------------------

export interface Spot {
  status: Status;
  /** The lane's value; ignored when the board is not grouped. */
  lane: string | null;
  /** The place in the target column, counted without the card being moved. */
  index: number;
}

export interface Step {
  name: string;
  input: Record<string, unknown>;
  /** Shown on the card at once. */
  change: Partial<Card>;
}

/** What it takes to put a card in a spot: a change of lane, of column, then of place. */
export function dropSteps(
  card: Card,
  to: Spot,
  grouping: Grouping,
  /** The target column as it is shown, which may include the card itself. */
  column: readonly Card[],
): Step[] {
  const steps: Step[] = [];
  const from = laneValue(card, grouping);
  if (grouping !== 'none' && to.lane !== from) {
    if (grouping === 'assignee') {
      steps.push({
        name: 'ticket.assign',
        input: { id: card.id, assignee: to.lane },
        change: { assignee: to.lane ?? undefined },
      });
    } else if (grouping === 'priority' && to.lane !== null) {
      steps.push({
        name: 'ticket.update',
        input: { id: card.id, priority: to.lane },
        change: { priority: to.lane as Card['priority'] },
      });
    } else if (grouping === 'epic') {
      steps.push({
        name: 'ticket.update',
        input: { id: card.id, epic: to.lane },
        change: { epic: to.lane ?? undefined },
      });
    }
  }
  if (to.status !== card.status) {
    steps.push({
      name: 'ticket.move',
      input: { id: card.id, to: to.status },
      change: { status: to.status },
    });
  }
  const others = column.filter((other) => other.id !== card.id);
  const index = Math.max(0, Math.min(to.index, others.length));
  const above = others[index - 1];
  const below = others[index];
  // Dropped back where it was: nothing to reorder.
  const stays = column.findIndex((other) => other.id === card.id) === index;
  if (others.length > 0 && !stays) {
    const rank = rankBetween(above?.rank, below?.rank);
    steps.push({
      name: 'ticket.rank',
      input:
        below === undefined ? { id: card.id, after: above?.id } : { id: card.id, before: below.id },
      change: rank === undefined ? {} : { rank },
    });
  }
  return steps;
}

// --- carrying by keyboard ------------------------------------------------------------------

export type Direction = 'left' | 'right' | 'up' | 'down';

/**
 * Where a carried card goes on an arrow: along the columns of its lane, or up and down its
 * column. Returns the same spot at an edge.
 */
export function carry(spot: Spot, direction: Direction, lane: Lane, id: string): Spot {
  const at = STATUSES.indexOf(spot.status);
  const length = (status: Status) => lane.columns[status].filter((card) => card.id !== id).length;
  switch (direction) {
    case 'left':
    case 'right': {
      const next = STATUSES[at + (direction === 'left' ? -1 : 1)];
      if (next === undefined) return spot;
      return { ...spot, status: next, index: Math.min(spot.index, length(next)) };
    }
    case 'up':
      return { ...spot, index: Math.max(0, spot.index - 1) };
    case 'down':
      return { ...spot, index: Math.min(length(spot.status), spot.index + 1) };
  }
}

// --- moving the focus ----------------------------------------------------------------------

/**
 * The card the keyboard visits next from `id`: down and up its column, or across to the
 * nearest place in the next column with cards, within its lane.
 */
export function neighbour(
  lanes: readonly Lane[],
  id: string,
  direction: Direction,
): string | undefined {
  for (const [laneAt, lane] of lanes.entries()) {
    for (const [statusAt, status] of STATUSES.entries()) {
      const column = lane.columns[status];
      const index = column.findIndex((card) => card.id === id);
      if (index === -1) continue;
      if (direction === 'down') {
        return column[index + 1]?.id ?? firstOf(lanes, laneAt + 1, statusAt, 1);
      }
      if (direction === 'up') {
        return column[index - 1]?.id ?? firstOf(lanes, laneAt - 1, statusAt, -1);
      }
      const step = direction === 'left' ? -1 : 1;
      for (let next = statusAt + step; next >= 0 && next < STATUSES.length; next += step) {
        const cards = lane.columns[STATUSES[next] as Status];
        if (cards.length > 0) return cards[Math.min(index, cards.length - 1)]?.id;
      }
      return undefined;
    }
  }
  return undefined;
}

/** The first card (or last, going up) of the same column in the nearest lane that has one. */
function firstOf(
  lanes: readonly Lane[],
  from: number,
  statusAt: number,
  step: number,
): string | undefined {
  const status = STATUSES[statusAt] as Status;
  for (let at = from; at >= 0 && at < lanes.length; at += step) {
    const cards = lanes[at]?.columns[status] ?? [];
    if (cards.length > 0) return (step > 0 ? cards[0] : cards.at(-1))?.id;
  }
  return undefined;
}

// --- showing a carried card -----------------------------------------------------------------

/** Where a card sits on the board as laid out, or nothing when it is not shown. */
export function spotOf(lanes: readonly Lane[], id: string): Spot | undefined {
  for (const lane of lanes) {
    for (const status of STATUSES) {
      const index = lane.columns[status].findIndex((card) => card.id === id);
      if (index !== -1) return { status, lane: lane.value, index };
    }
  }
  return undefined;
}

/**
 * The lanes with one card taken from where it is and shown at `spot` instead, as it is
 * carried by the keyboard before it is dropped. The card's own fields are left as they are.
 */
export function placeCarried(lanes: readonly Lane[], id: string, spot: Spot): Lane[] {
  const found = lanes
    .flatMap((lane) => STATUSES.flatMap((status) => lane.columns[status]))
    .find((card) => card.id === id);
  if (found === undefined) return [...lanes];
  return lanes.map((lane) => {
    const columns = emptyColumns();
    for (const status of STATUSES) {
      const cards = lane.columns[status].filter((card) => card.id !== id);
      if (lane.value === spot.lane && status === spot.status) {
        cards.splice(Math.max(0, Math.min(spot.index, cards.length)), 0, found);
      }
      columns[status] = cards;
    }
    const count = STATUSES.reduce((sum, status) => sum + columns[status].length, 0);
    return { ...lane, columns, count };
  });
}
