/** Small builders for tests of the rules: a valid record with the fields a test cares about. */
import { lookupIn, type TicketLookup } from '../../library/model/board.js';
import { defaultConfig } from '../../library/model/defaults.js';
import type { Config, Sprint, Ticket } from '../../library/model/types.js';

export function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 'GEN-1',
    title: 'Add email sign-in',
    type: 'story',
    status: 'todo',
    priority: 'p2',
    labels: [],
    depends_on: [],
    links: { relates: [], duplicates: [] },
    rank: 'i001',
    created: '2026-11-16T09:00:00Z',
    updated: '2026-11-16T09:00:00Z',
    body: '',
    ...overrides,
  };
}

export function makeSprint(overrides: Partial<Sprint> = {}): Sprint {
  return {
    id: 'S1',
    name: 'Sign-in',
    status: 'planned',
    created: '2026-11-16T09:00:00Z',
    body: '',
    ...overrides,
  };
}

export function makeConfig(overrides: Partial<Config> = {}): Config {
  return { ...defaultConfig('GEN', 'Genesis', ['sherwin', 'bharat']), ...overrides };
}

export function byId(tickets: readonly Ticket[]): Map<string, Ticket> {
  return new Map(tickets.map((ticket) => [ticket.id, ticket]));
}

export function lookupOf(
  tickets: readonly Ticket[],
  archived: readonly Ticket[] = [],
): TicketLookup {
  return lookupIn({ tickets: byId(tickets), archived: byId(archived) });
}
