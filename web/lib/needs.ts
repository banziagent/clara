/**
 * What needs the person at this page (SPEC D7, "Needs you"): the questions agents are blocked
 * on, the work waiting for their review, and the comments that mention them. The server's
 * `activity.inbox` says what there is; the live board says what has happened since, so an
 * answered question or an approved review leaves the list, and the header's count, at once
 * rather than when the inbox is next asked.
 */
import type { Ticket } from '../../library/model/types.js';
import type { Card, Event } from '../client/types.js';

/** What `activity.inbox` answers. */
export interface Inbox {
  blocked: Ticket[];
  review: Ticket[];
  mentions: { ticket: Ticket; event: Event }[];
}

export interface Needs {
  /** Blocked tickets with the question that blocks them. */
  questions: Card[];
  /** Work in review the person may approve. */
  reviews: Card[];
  /** Comments naming the person, newest first, with the ticket each is on. */
  mentions: { card: Card; event: Event }[];
}

export const NOTHING_NEEDED: Needs = { questions: [], reviews: [], mentions: [] };

/**
 * The inbox as the board now stands. A ticket the board no longer shows, or has moved out of
 * the status it was listed for, is left out; so is a mention the person has acted on since,
 * by any change of their own to that ticket, as `activity.inbox` itself decides.
 */
export function needsOf(
  inbox: Inbox | undefined,
  cards: ReadonlyMap<string, Card>,
  events: readonly Event[],
  me: string | undefined,
): Needs {
  if (inbox === undefined) return NOTHING_NEEDED;
  const still = (ticket: Ticket, status: Card['status']) => {
    const card = cards.get(ticket.id);
    return card !== undefined && card.status === status ? [card] : [];
  };
  const actedSince = (ticket: string, ts: string) => {
    const at = Date.parse(ts);
    return events.some(
      (event) => event.ticket === ticket && event.actor === me && Date.parse(event.ts) > at,
    );
  };
  const mentions = inbox.mentions
    .flatMap(({ ticket, event }) => {
      const card = cards.get(ticket.id);
      return card === undefined || actedSince(ticket.id, event.ts) ? [] : [{ card, event }];
    })
    .sort((a, b) => Date.parse(b.event.ts) - Date.parse(a.event.ts));
  return {
    questions: inbox.blocked.flatMap((ticket) => still(ticket, 'blocked')),
    reviews: inbox.review.flatMap((ticket) => still(ticket, 'in_review')),
    mentions,
  };
}

/** How many tickets need the person: each counted once, however many reasons it has. */
export function countNeeds(needs: Needs): number {
  return new Set([
    ...needs.questions.map((card) => card.id),
    ...needs.reviews.map((card) => card.id),
    ...needs.mentions.map((mention) => mention.card.id),
  ]).size;
}
