/**
 * The changes a person makes to a ticket from anywhere on the page: a card's menu, the
 * keyboard (`s`, `a`, `p`), the palette or the ticket panel all come here, so a move reads
 * and rolls back the same way whichever door it came through.
 */
import { HELD_STATUSES } from '../../library/rules/claims.js';
import type { CallError, Card } from '../client/types.js';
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
import { isRefusal } from './store.js';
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

/**
 * Answers the question a ticket is blocked on, which sends it back to work. True when the
 * board took the answer, so the box it was typed in can close.
 */
export async function answerTicket(clara: Clara, card: Card, answer: string): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.answer',
    { id: card.id, answer },
    {
      optimistic: [
        {
          id: card.id,
          change: { status: 'in_progress', blocked_question: undefined, blocked_reason: undefined },
        },
      ],
      done: `Answered ${card.id}; it is back in progress.`,
    },
  );
  return !isRefusal(result);
}

/** Accepts work in review, which makes it done. An author never approves its own (D2). */
export async function approveTicket(clara: Clara, card: Card): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.approve',
    { id: card.id },
    {
      optimistic: [{ id: card.id, change: { status: 'done' } }],
      done: `Approved ${card.id}; it is done.`,
    },
  );
  return !isRefusal(result);
}

/** Sends work in review back to its holder with a note on what to change. */
export async function requestChanges(clara: Clara, card: Card, note: string): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.request_changes',
    { id: card.id, note },
    {
      optimistic: [{ id: card.id, change: { status: 'in_progress' } }],
      done: `Sent ${card.id} back for changes.`,
    },
  );
  return !isRefusal(result);
}

/** Comments on a ticket, as a reply to whoever mentioned the person there. */
export async function commentOn(clara: Clara, card: Card, text: string): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.comment',
    { id: card.id, text },
    { done: `Commented on ${card.id}.` },
  );
  return !isRefusal(result);
}

/**
 * Changes some of a ticket's fields, shown on its card at once. `input` is what
 * `ticket.update` takes, where `null` clears a field; `shown` is how the card looks after.
 * True when the board took it.
 */
export async function updateTicket(
  clara: Clara,
  id: string,
  input: Record<string, unknown>,
  shown: Partial<Card>,
  done: string,
): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.update',
    { id, ...input },
    { optimistic: [{ id, change: shown }], done, undo: true },
  );
  return !isRefusal(result);
}

/**
 * Saves a ticket's text, edited from `base`. When someone else changed the text since, the
 * board refuses (STALE_EDIT) and the refusal comes back, so the editor keeps what was typed.
 */
export async function saveBody(
  clara: Clara,
  id: string,
  body: string,
  base: string,
  shown: Partial<Card> = {},
): Promise<true | CallError> {
  const result = await clara.store.act(
    'ticket.update',
    { id, body, base },
    { optimistic: [{ id, change: shown }], quiet: true },
  );
  return isRefusal(result) ? result : true;
}

export type LinkKind = 'depends_on' | 'relates' | 'duplicates';

/** Links two tickets, or takes a link away. A dependency loop is refused by the board. */
export async function linkTickets(
  clara: Clara,
  id: string,
  kind: LinkKind,
  target: string,
  on: boolean,
): Promise<boolean> {
  const result = await clara.store.act(
    on ? 'ticket.link' : 'ticket.unlink',
    { id, kind, target },
    {
      done: on
        ? kind === 'depends_on'
          ? `${id} now depends on ${target}.`
          : `Linked ${id} to ${target}.`
        : kind === 'depends_on'
          ? `${id} no longer depends on ${target}.`
          : `Unlinked ${id} from ${target}.`,
      undo: true,
    },
  );
  return !isRefusal(result);
}

/** Turns down work in review: back to todo with nobody on it, and the note says why. */
export async function rejectTicket(clara: Clara, card: Card, note: string): Promise<boolean> {
  const result = await clara.store.act(
    'ticket.reject',
    { id: card.id, note },
    {
      optimistic: [{ id: card.id, change: { status: 'todo', assignee: undefined } }],
      done: `Rejected ${card.id}; it is back in todo.`,
    },
  );
  return !isRefusal(result);
}

/** Takes a ticket off the board, keeping its history; restoring brings it back. */
export async function archiveTicket(clara: Clara, id: string, on: boolean): Promise<boolean> {
  const result = await clara.store.act(
    on ? 'ticket.archive' : 'ticket.restore',
    { id },
    { done: on ? `Archived ${id}.` : `Restored ${id} to the board.`, undo: on },
  );
  return !isRefusal(result);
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
