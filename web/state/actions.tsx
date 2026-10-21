/**
 * The changes a person makes to a ticket from anywhere on the page: a card's menu, the
 * keyboard (`s`, `a`, `p`), the palette or the ticket panel all come here, so a move reads
 * and rolls back the same way whichever door it came through.
 */
import { HELD_STATUSES } from '../../library/rules/claims.js';
import type { Card } from '../client/types.js';
import { PriorityIcon, StatusIcon } from '../icons.js';
import {
  actorName,
  isAgent,
  PRIORITIES,
  priorityLabel,
  STATUSES,
  type Status,
  statusLabel,
} from '../lib/format.js';
import type { Clara } from './context.js';
import type { Choice } from './ui.js';

/**
 * What a move does to a card as the board will record it: a person who moves an unheld
 * ticket into work holds it.
 */
export function moveChange(clara: Clara, card: Card, to: Status): Partial<Card> {
  const change: Partial<Card> = { status: to };
  const me = clara.store.me.value;
  if (
    HELD_STATUSES.includes(to) &&
    card.assignee === undefined &&
    card.type !== 'epic' &&
    me !== undefined
  ) {
    change.assignee = me;
  }
  return change;
}

/** Moves a ticket, showing it in its new column at once, with an undo in the toast. */
export function moveTicket(clara: Clara, card: Card, to: Status) {
  const change = moveChange(clara, card, to);
  return clara.store.act(
    'ticket.move',
    { id: card.id, to },
    {
      optimistic: [{ id: card.id, change }],
      done: `Moved ${card.id} to ${statusLabel(to)}.`,
      undo: true,
    },
  );
}

export function assignTicket(clara: Clara, card: Card, assignee: string | null) {
  return clara.store.act(
    'ticket.assign',
    { id: card.id, assignee },
    {
      optimistic: [{ id: card.id, change: { assignee: assignee ?? undefined } }],
      done:
        assignee === null
          ? `${card.id} is unassigned.`
          : `Assigned ${card.id} to ${actorName(assignee)}.`,
      undo: true,
    },
  );
}

export function setPriority(clara: Clara, card: Card, priority: Card['priority']) {
  return clara.store.act(
    'ticket.update',
    { id: card.id, priority },
    {
      optimistic: [{ id: card.id, change: { priority } }],
      done: `Set ${card.id} to ${priorityLabel(priority)}.`,
      undo: true,
    },
  );
}

export function statusChoices(clara: Clara, card: Card): Choice[] {
  return STATUSES.map((status) => ({
    id: `status-${status}`,
    label: statusLabel(status),
    keywords: status,
    icon: <StatusIcon status={status} />,
    current: card.status === status,
    run: () => {
      if (card.status !== status) void moveTicket(clara, card, status);
    },
  }));
}

/** Everyone who can hold a ticket: the board's people, its agents, and whoever is here. */
export function assignees(clara: Clara): string[] {
  const board = clara.store.board.value;
  const people = new Set(board?.config.people ?? []);
  const me = clara.store.me.value;
  if (me !== undefined && !isAgent(me)) people.add(me);
  const agents = (board?.agents ?? []).map((agent) => `agent:${agent.name}`);
  return [...[...people].sort((a, b) => a.localeCompare(b)), ...agents];
}

export function assigneeChoices(clara: Clara, card: Card): Choice[] {
  const me = clara.store.me.value;
  const choices: Choice[] = [
    {
      id: 'assignee-none',
      label: 'Nobody',
      keywords: 'unassigned none',
      current: card.assignee === undefined,
      run: () => {
        if (card.assignee !== undefined) void assignTicket(clara, card, null);
      },
    },
  ];
  for (const actor of assignees(clara)) {
    choices.push({
      id: `assignee-${actor}`,
      label: actorName(actor),
      keywords: actor,
      group: isAgent(actor) ? 'Agents' : 'People',
      ...(actor === me ? { hint: 'you' } : {}),
      current: card.assignee === actor,
      run: () => {
        if (card.assignee !== actor) void assignTicket(clara, card, actor);
      },
    });
  }
  return choices;
}

export function priorityChoices(clara: Clara, card: Card): Choice[] {
  return PRIORITIES.map((priority) => ({
    id: `priority-${priority}`,
    label: priorityLabel(priority),
    keywords: priority,
    icon: <PriorityIcon priority={priority} />,
    current: card.priority === priority,
    run: () => {
      if (card.priority !== priority) void setPriority(clara, card, priority);
    },
  }));
}

export type PickerKind = 'status' | 'assignee' | 'priority';

const PICKERS: Record<
  PickerKind,
  { title: (id: string) => string; placeholder: string; choices: typeof statusChoices }
> = {
  status: {
    title: (id) => `Status of ${id}`,
    placeholder: 'Move to…',
    choices: statusChoices,
  },
  assignee: {
    title: (id) => `Assign ${id}`,
    placeholder: 'Assign to…',
    choices: assigneeChoices,
  },
  priority: {
    title: (id) => `Priority of ${id}`,
    placeholder: 'Set priority…',
    choices: priorityChoices,
  },
};

/** Opens a picker for one ticket. Says nothing and opens nothing when the ticket is gone. */
export function openPicker(clara: Clara, kind: PickerKind, id: string): boolean {
  const card = clara.store.byId.value.get(id);
  if (card === undefined) return false;
  const picker = PICKERS[kind];
  clara.ui.picker.value = {
    title: picker.title(card.id),
    placeholder: picker.placeholder,
    choices: picker.choices(clara, card),
  };
  return true;
}
