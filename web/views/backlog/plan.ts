/**
 * The backlog's arithmetic, apart from the page so it can be tested alone: which group each
 * ticket sits in, where every row of a long list is drawn and which of them are on screen,
 * where a ticket carried by the keyboard goes next, and what a drop or a bulk edit asks the
 * board to do.
 *
 * The backlog is the work not done yet, in the one order the board shares (D-089), cut into
 * the sprints it is planned for: the active sprint, the planned ones, any closed sprint that
 * still holds unfinished work, then the tickets in no sprint. Epics are the frame around the
 * work rather than work, so they are left out, as finished tickets are.
 */
import { rankBetween } from '../../../library/rules/rank.js';
import type { Card, Sprint } from '../../client/types.js';
import type { Status } from '../../lib/format.js';
import type { Step } from '../board/plan.js';

export interface Group {
  /** Unique among the groups: the sprint's id with a prefix, since "no sprint" is one too. */
  key: string;
  /** The sprint's id, or `null` for the tickets in no sprint. */
  value: string | null;
  /** The sprint, when the board has it. */
  sprint: Sprint | undefined;
  /** Unfinished tickets in rank order, as the filter leaves them. */
  cards: Card[];
  /** Finished tickets in the sprint, whatever the filter says. */
  done: number;
}

export function groupKey(value: string | null): string {
  return value === null ? 'group-none' : `group-${value}`;
}

const STATE_ORDER: Readonly<Record<string, number>> = { active: 0, planned: 1, closed: 2 };

function sprintNumber(id: string): number {
  return Number(id.replace(/^\D+/, '')) || 0;
}

/**
 * The groups, each holding its tickets in the order given (the board's order). Every active
 * and planned sprint has a group, empty or not, so work can be dropped into it; a closed
 * sprint has one only while unfinished work is still in it.
 */
export function groupsOf(
  cards: readonly Card[],
  sprints: readonly Sprint[],
  /** The tickets the filter leaves, or every ticket. */
  shown?: ReadonlySet<string>,
): Group[] {
  const groups = new Map<string | null, Group>();
  const group = (value: string | null) => {
    let found = groups.get(value);
    if (found === undefined) {
      found = {
        key: groupKey(value),
        value,
        sprint: sprints.find((sprint) => sprint.id === value),
        cards: [],
        done: 0,
      };
      groups.set(value, found);
    }
    return found;
  };
  for (const sprint of sprints) if (sprint.status !== 'closed') group(sprint.id);
  for (const card of cards) {
    if (card.type === 'epic' || card.status === 'done') continue;
    const found = group(card.sprint ?? null);
    if (shown === undefined || shown.has(card.id)) found.cards.push(card);
  }
  group(null);
  for (const card of cards) {
    if (card.type === 'epic' || card.status !== 'done' || card.sprint === undefined) continue;
    const found = groups.get(card.sprint);
    if (found !== undefined) found.done++;
  }
  const order = (found: Group) =>
    found.value === null ? 3 : (STATE_ORDER[found.sprint?.status ?? 'closed'] ?? 2);
  return [...groups.values()].sort(
    (a, b) =>
      order(a) - order(b) ||
      sprintNumber(a.value ?? '') - sprintNumber(b.value ?? '') ||
      (a.value ?? '').localeCompare(b.value ?? ''),
  );
}

/** Points on the tickets shown in a group; a ticket without points adds nothing. */
export function pointsOf(group: Group): number {
  return group.cards.reduce((sum, card) => sum + (card.points ?? 0), 0);
}

// --- laying out a long list -----------------------------------------------------------------

export type Item =
  | { kind: 'head'; key: string; group: Group; top: number; height: number }
  | {
      kind: 'row';
      key: string;
      group: Group;
      card: Card;
      /** The row's place in its group. */
      index: number;
      top: number;
      height: number;
    }
  | { kind: 'empty'; key: string; group: Group; top: number; height: number }
  | { kind: 'add'; key: string; group: Group; top: number; height: number };

export interface Sizes {
  head: number;
  row: number;
  /** The quick-add line at the foot of a group, and the line saying a group is empty. */
  foot: number;
  /** Space after each group. */
  gap: number;
}

export interface Layout {
  items: Item[];
  height: number;
}

/**
 * Where every line of the list is drawn, top to bottom: each group's head, then (unless the
 * group is folded) its rows, or a line saying it has none, and its quick-add line. With
 * `adds` false, as on a board that cannot be changed, no group has a quick-add line.
 */
export function layOut(
  groups: readonly Group[],
  folded: ReadonlySet<string>,
  sizes: Sizes,
  adds = true,
): Layout {
  const items: Item[] = [];
  let top = 0;
  for (const group of groups) {
    items.push({ kind: 'head', key: `${group.key}/head`, group, top, height: sizes.head });
    top += sizes.head;
    if (!folded.has(group.key)) {
      if (group.cards.length === 0) {
        items.push({ kind: 'empty', key: `${group.key}/empty`, group, top, height: sizes.foot });
        top += sizes.foot;
      }
      for (const [index, card] of group.cards.entries()) {
        items.push({ kind: 'row', key: card.id, group, card, index, top, height: sizes.row });
        top += sizes.row;
      }
      if (adds) {
        items.push({ kind: 'add', key: `${group.key}/add`, group, top, height: sizes.foot });
        top += sizes.foot;
      }
    }
    top += sizes.gap;
  }
  return { items, height: top };
}

/** The first item whose bottom is below `y`, found by halving. */
function firstBelow(items: readonly Item[], y: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const item = items[middle] as Item;
    if (item.top + item.height <= y) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The items on screen when the list is scrolled to `top` and `height` of it shows, with
 * `extra` pixels either side, and any items that must stay drawn (the one with the
 * keyboard's focus, a quick-add line being typed in) wherever they are.
 */
export function windowOf(
  layout: Layout,
  top: number,
  height: number,
  extra: number,
  keep: ReadonlySet<string> = new Set(),
): Item[] {
  const { items } = layout;
  const from = firstBelow(items, Math.max(0, top - extra));
  const shown: Item[] = [];
  const bottom = top + height + extra;
  for (let at = from; at < items.length; at++) {
    const item = items[at] as Item;
    if (item.top >= bottom) break;
    shown.push(item);
  }
  if (keep.size > 0) {
    const have = new Set(shown.map((item) => item.key));
    for (const item of items) if (keep.has(item.key) && !have.has(item.key)) shown.push(item);
  }
  return shown;
}

// --- moving tickets -------------------------------------------------------------------------

export interface Spot {
  /** The sprint's id, or `null` for no sprint. */
  group: string | null;
  /** The place among the group's tickets, counted without the ticket being moved. */
  index: number;
}

/** Where a ticket sits in the backlog as shown, or nowhere. */
export function spotOf(groups: readonly Group[], id: string): Spot | undefined {
  for (const group of groups) {
    const index = group.cards.findIndex((card) => card.id === id);
    if (index !== -1) return { group: group.value, index };
  }
  return undefined;
}

/**
 * Where a carried ticket goes on up or down: one place along its group, and past the first
 * or last place into the group before or after, skipping folded groups. Returns the same
 * spot at either end of the list.
 */
export function carry(
  groups: readonly Group[],
  spot: Spot,
  direction: 'up' | 'down',
  id: string,
  folded: ReadonlySet<string> = new Set(),
): Spot {
  const open = groups.filter((group) => !folded.has(group.key) || group.value === spot.group);
  const at = open.findIndex((group) => group.value === spot.group);
  const length = (group: Group) => group.cards.filter((card) => card.id !== id).length;
  const here = open[at];
  if (here === undefined) return spot;
  if (direction === 'up') {
    if (spot.index > 0) return { ...spot, index: spot.index - 1 };
    const before = open[at - 1];
    return before === undefined ? spot : { group: before.value, index: length(before) };
  }
  if (spot.index < length(here)) return { ...spot, index: spot.index + 1 };
  const after = open[at + 1];
  return after === undefined ? spot : { group: after.value, index: 0 };
}

/** The groups with one ticket taken from where it is and shown at `spot` instead. */
export function placeCarried(groups: readonly Group[], id: string, spot: Spot): Group[] {
  const found = groups.flatMap((group) => group.cards).find((card) => card.id === id);
  if (found === undefined) return [...groups];
  return groups.map((group) => {
    const had = group.cards.some((card) => card.id === id);
    if (!had && group.value !== spot.group) return group;
    const cards = group.cards.filter((card) => card.id !== id);
    if (group.value === spot.group) {
      cards.splice(Math.max(0, Math.min(spot.index, cards.length)), 0, found);
    }
    return { ...group, cards };
  });
}

/**
 * Where a ticket dragged to `y` (from the top of the list) would land: above or below the
 * row under the pointer by which half it is in, at the top of a group whose head it is over,
 * and at the end of a group whose foot it is over. Nowhere in the gaps between groups.
 */
export function targetAt(layout: Layout, y: number, id: string): Spot | undefined {
  const at = firstBelow(layout.items, y);
  const item = layout.items[at];
  if (item === undefined || y < item.top) return undefined;
  const others = item.group.cards.filter((card) => card.id !== id);
  switch (item.kind) {
    case 'head':
      return { group: item.group.value, index: 0 };
    case 'empty':
    case 'add':
      return { group: item.group.value, index: others.length };
    case 'row': {
      if (item.card.id === id) return { group: item.group.value, index: item.index };
      const index = others.findIndex((card) => card.id === item.card.id);
      const lower = y >= item.top + item.height / 2;
      return { group: item.group.value, index: index + (lower ? 1 : 0) };
    }
  }
}

/** What it takes to put a ticket at a spot: a change of sprint, then of place. */
export function dropSteps(card: Card, to: Spot, groups: readonly Group[]): Step[] {
  const steps: Step[] = [];
  const from = card.sprint ?? null;
  if (to.group !== from) {
    steps.push({
      name: 'ticket.update',
      input: { id: card.id, sprint: to.group },
      change: { sprint: to.group ?? undefined },
    });
  }
  const column = groups.find((group) => group.value === to.group)?.cards ?? [];
  const others = column.filter((other) => other.id !== card.id);
  const index = Math.max(0, Math.min(to.index, others.length));
  const above = others[index - 1];
  const below = others[index];
  const stays = to.group === from && column.findIndex((other) => other.id === card.id) === index;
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

// --- editing many at once -------------------------------------------------------------------

export type BulkField = 'status' | 'assignee' | 'priority' | 'sprint';

/**
 * One step for each chosen ticket that the edit changes; a ticket that already has the value
 * is left alone. `moved` says what a move shows at once, as a single move does.
 */
export function bulkSteps(
  cards: readonly Card[],
  field: BulkField,
  value: string | null,
  moved: (card: Card, to: Status) => Partial<Card>,
): Step[] {
  const steps: Step[] = [];
  for (const card of cards) {
    switch (field) {
      case 'status':
        if (value === null || card.status === value) break;
        steps.push({
          name: 'ticket.move',
          input: { id: card.id, to: value },
          change: moved(card, value as Status),
        });
        break;
      case 'assignee':
        if ((card.assignee ?? null) === value) break;
        steps.push({
          name: 'ticket.assign',
          input: { id: card.id, assignee: value },
          change: { assignee: value ?? undefined },
        });
        break;
      case 'priority':
        if (value === null || card.priority === value) break;
        steps.push({
          name: 'ticket.update',
          input: { id: card.id, priority: value },
          change: { priority: value as Card['priority'] },
        });
        break;
      case 'sprint':
        if ((card.sprint ?? null) === value) break;
        steps.push({
          name: 'ticket.update',
          input: { id: card.id, sprint: value },
          change: { sprint: value ?? undefined },
        });
        break;
    }
  }
  return steps;
}

/** The ids from one row to another in the order shown, both included, for a shift-click. */
export function rangeOf(order: readonly string[], from: string, to: string): string[] {
  const start = order.indexOf(from);
  const end = order.indexOf(to);
  if (start === -1 || end === -1) return end === -1 ? [] : [to];
  return order.slice(Math.min(start, end), Math.max(start, end) + 1);
}
