/**
 * The whole board in one answer, for a page that draws it: every live ticket as a card,
 * the sprints, releases, agents and saved views, and the settings. The web app reads it once
 * and then follows the changes (`server/live.ts`), so a card carries what the board shows
 * without the ticket's body.
 */
import { z } from 'zod';
import { getSection, HANDOFF_TITLE, parseCriteria } from '../format/body.js';
import type { TicketLookup } from '../model/board.js';
import {
  agentFrontSchema,
  ticketFrontSchema,
  timestampSchema,
  viewSchema,
} from '../model/schemas.js';
import type { Ticket } from '../model/types.js';
import { unmetDependencies } from '../rules/deps.js';
import { compareRank } from '../rules/rank.js';
import { configOut, releaseOut, sprintOut } from './common.js';
import { cutText } from './context.js';
import { defineOperation } from './define.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;

/** Enough of a handoff note for a card's last line; the ticket shows all of it. */
export const CARD_HANDOFF_LIMIT = 280;

export const cardOut = ticketFrontSchema.extend({
  updated: timestampSchema,
  /** The acceptance criteria met, of how many. */
  criteria: z.object({ done: z.number(), total: z.number() }),
  /** Dependencies that are not done yet. */
  waiting_for: z.array(z.string()),
  /** The start of the handoff note, when there is one. */
  handoff: z.string().optional(),
});
export type Card = z.output<typeof cardOut>;

/** A ticket as the board draws it. */
export function cardOf(ticket: Ticket, lookup: TicketLookup): Card {
  const { body, extra: _extra, ...front } = ticket;
  const criteria = parseCriteria(body);
  const card: Card = {
    ...front,
    criteria: { done: criteria.filter((c) => c.done).length, total: criteria.length },
    waiting_for: unmetDependencies(ticket, lookup),
  };
  const handoff = getSection(body, HANDOFF_TITLE)?.trim();
  if (handoff !== undefined && handoff !== '') card.handoff = cutText(handoff, CARD_HANDOFF_LIMIT);
  return card;
}

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const boardGet = defineOperation({
  name: 'board.get',
  title: 'Read the whole board',
  description:
    'Every live ticket as a card (its fields without the body, how many acceptance criteria are met, what it waits for, and the start of its handoff note), with the sprints, releases, agents, saved views and settings, and the files that could not be read. The version says which state of the board this is.',
  input: z.strictObject({}),
  output: z.object({
    version: z.string(),
    config: configOut,
    tickets: z.array(cardOut),
    sprints: z.array(sprintOut),
    releases: z.array(releaseOut),
    agents: z.array(agentFrontSchema),
    views: z.array(viewSchema.extend({ extra: z.record(z.string(), z.unknown()).optional() })),
    problems: z.array(z.object({ path: z.string(), message: z.string(), hint: z.string() })),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['rest', 'sdk'],
  readOnly: true,
  run(tx) {
    const tickets = [...tx.liveTickets().values()].sort(compareRank);
    return {
      version: tx.board.version,
      config: tx.config,
      tickets: tickets.map((ticket) => cardOf(ticket, tx.lookup)),
      sprints: [...tx.sprints().values()].sort(byId),
      releases: [...tx.releases().values()].sort(byId),
      agents: [...tx.agents().values()]
        .map(({ body: _body, extra: _extra, ...agent }) => agent)
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
      views: [...tx.views().values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
      problems: tx.board.problems.map(({ path, message, hint }) => ({ path, message, hint })),
    };
  },
});
