/**
 * What an event says, in a few words, as the activity feed, the timeline, the agent's line on
 * a card and the live region say it. The CLI says the same things (`cli/print.ts`).
 */
import type { Card, Event } from '../client/types.js';
import { actorName, statusLabel } from './format.js';

function firstLine(text: string, max: number): string {
  const line = text.split(/\r\n|\r|\n/, 1)[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** `claimed`, `moved to In review`, `commented: "…"` */
export function eventText(event: Event, max = 80): string {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '');
  const quoted = (value: string) => (value === '' ? '' : `: “${firstLine(value, max)}”`);
  switch (event.kind) {
    case 'created':
      return `created${quoted(text('title'))}`;
    case 'moved':
      return `moved to ${statusLabel(text('to'))}`;
    case 'commented':
      return `commented${quoted(text('text'))}`;
    case 'blocked':
      return `asked${quoted(text('question') || text('reason'))}`;
    case 'answered':
      return `answered${quoted(text('answer'))}`;
    case 'completed':
      return `finished${quoted(text('summary'))}`;
    case 'checkpointed':
      return 'saved a checkpoint';
    case 'claimed':
      return 'claimed';
    case 'released':
      return 'let go';
    case 'approved':
      return `approved${quoted(text('note'))}`;
    case 'rejected':
      return `rejected${quoted(text('note'))}`;
    case 'changes_requested':
      return `asked for changes${quoted(text('note'))}`;
    case 'assigned':
      return typeof data.assignee === 'string'
        ? `assigned to ${actorName(data.assignee)}`
        : 'unassigned';
    case 'updated': {
      const fields = Array.isArray(data.fields) ? (data.fields as string[]) : [];
      return fields.length === 0 ? 'edited' : `edited ${fields.join(', ').replaceAll('_', ' ')}`;
    }
    case 'renumbered':
      return text('old_id') === '' ? 'renumbered' : `renumbered from ${text('old_id')}`;
    case 'sprint_created':
    case 'sprint_updated':
    case 'sprint_started':
    case 'sprint_closed':
      return `${event.kind.slice('sprint_'.length)} sprint ${text('sprint')}`.trimEnd();
    case 'release_created':
    case 'release_shipped':
      return `${event.kind === 'release_created' ? 'created' : 'shipped'} release ${text('release')}`.trimEnd();
    case 'view_saved':
    case 'view_deleted':
      return `${event.kind === 'view_saved' ? 'saved' : 'deleted'} view ${text('view')}`.trimEnd();
    case 'doc_saved':
      return `saved ${text('path') || 'a document'}`;
    case 'config_changed':
      return 'changed the settings';
    default:
      return event.kind.replaceAll('_', ' ');
  }
}

/** Kinds whose sentence takes the ticket as its object: "claude claimed CLA-12". */
const TAKES_TICKET: Record<string, string> = {
  claimed: 'claimed',
  released: 'let go of',
  approved: 'approved',
  rejected: 'rejected',
  created: 'created',
  completed: 'finished',
  archived: 'archived',
  restored: 'restored',
};

/** One sentence for the live region: "claude moved CLA-12 to In review". */
export function eventSentence(event: Event): string {
  const who = actorName(event.actor);
  if (event.ticket === undefined) return `${who} ${eventText(event, 60)}`;
  if (event.kind === 'moved') {
    const to = (event.data as { to?: string } | undefined)?.to ?? '';
    return `${who} moved ${event.ticket} to ${statusLabel(to)}`;
  }
  const verb = TAKES_TICKET[event.kind];
  if (verb !== undefined) return `${who} ${verb} ${event.ticket}`;
  if (event.kind === 'blocked') return `${who} asked a question on ${event.ticket}`;
  if (event.kind === 'answered') return `${who} answered the question on ${event.ticket}`;
  if (event.kind === 'commented') return `${who} commented on ${event.ticket}`;
  if (event.kind === 'changes_requested') return `${who} asked for changes on ${event.ticket}`;
  return `${who} ${eventText(event, 60)} on ${event.ticket}`;
}

/**
 * What the agent holding a card is doing: its newest event, unless that is a checkpoint, when
 * the handoff it saved says more than "saved a checkpoint" does.
 */
export function liveLine(card: Card, event: Event | undefined): string | undefined {
  const handoff = card.handoff
    ?.split('\n')
    .find((line) => line.trim() !== '')
    ?.trim();
  if (event === undefined) return handoff;
  if (event.kind === 'checkpointed' && handoff !== undefined) return handoff;
  return eventText(event, 90);
}
