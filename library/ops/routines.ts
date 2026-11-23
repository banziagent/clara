/**
 * Routines (D14): tickets made on a schedule, such as "every Monday, audit the dependencies".
 * `routine.run` makes the ticket of each routine's current occurrence that has none yet;
 * `clara work` runs it as it starts, the Action's `routines` mode runs it on a schedule, and a
 * person can run it with `clara routine run`. Each ticket carries its occurrence in `origin`,
 * archived tickets included, so however often and from wherever it runs, an occurrence gets one
 * ticket.
 */
import { z } from 'zod';
import { closest, fail } from '../errors.js';
import { slugSchema } from '../model/schemas.js';
import type { Config } from '../model/types.js';
import { nextOccurrence, occurrence, routineOrigin } from '../rules/routines.js';
import { defineOperation } from './define.js';
import { ticketCreate } from './tickets.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const DOORS = ['cli', 'rest', 'sdk'] as const;

type Routine = Config['routines'][number];

const routineOut = z.object({
  name: z.string(),
  title: z.string(),
  every: z.string(),
  /** The occurrence due now: the latest day the schedule names, on or before today. */
  occurrence: z.string(),
  /** The occurrence after it. */
  next: z.string(),
  /** The ticket of the current occurrence, or `null` when it has none yet. */
  ticket: z.string().nullable(),
});

/** Every ticket that came from a routine, live or archived, by its `origin`. */
function madeByRoutines(tx: Transaction): Map<string, string> {
  const made = new Map<string, string>();
  for (const tickets of [tx.archivedTickets(), tx.liveTickets()]) {
    for (const ticket of tickets.values()) {
      if (ticket.origin?.startsWith('routine:')) made.set(ticket.origin, ticket.id);
    }
  }
  return made;
}

function picked(tx: Transaction, name: string | undefined): Routine[] {
  const routines = tx.config.routines;
  if (name === undefined) return [...routines];
  const routine = routines.find((r) => r.name === name);
  if (routine !== undefined) return [routine];
  const near = closest(
    name,
    routines.map((r) => r.name),
  );
  throw fail(
    'NOT_FOUND',
    `There is no routine ${name}.`,
    routines.length === 0
      ? 'The board has no routines. Add them to `routines` in `.clara/config.json`.'
      : `${near === undefined ? '' : `Did you mean ${near}? `}\`clara routine list\` shows them.`,
    { routine: name },
  );
}

function described(routine: Routine, today: string, made: Map<string, string>) {
  const date = occurrence(routine.every, today);
  return {
    name: routine.name,
    title: routine.title,
    every: routine.every,
    occurrence: date,
    next: nextOccurrence(routine.every, date),
    ticket: made.get(routineOrigin(routine.name, date)) ?? null,
  };
}

export const routineList = defineOperation({
  name: 'routine.list',
  title: 'List the routines',
  description:
    "The board's routines, each with the occurrence due now, the ticket made for it (or none yet) and when the next one is due. Days are UTC dates.",
  input: z.strictObject({}),
  output: z.object({ today: z.string(), routines: z.array(routineOut) }),
  callers: ['person', 'agent'],
  doors: DOORS,
  readOnly: true,
  run(tx) {
    const made = madeByRoutines(tx);
    return {
      today: tx.today,
      routines: tx.config.routines.map((routine) => described(routine, tx.today, made)),
    };
  },
});

export const routineRun = defineOperation({
  name: 'routine.run',
  title: 'Make the tickets routines are due',
  description:
    'Makes a ticket for each routine whose current occurrence has none, live or archived, and leaves the others alone, so it is safe to run as often as you like. Give `name` for one routine. The ticket is in todo, made by whoever runs it, with the routine in its `origin`.',
  input: z.strictObject({
    name: slugSchema.optional(),
    dry_run: z.boolean().optional(),
  }),
  output: z.object({
    today: z.string(),
    /** The routines given a ticket now, with it; in a dry run, `ticket` is `null`. */
    created: z.array(routineOut),
    /** The routines whose current occurrence already has its ticket. */
    existing: z.array(routineOut),
    dry_run: z.boolean(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: DOORS,
  readOnly: false,
  async run(tx, input) {
    const made = madeByRoutines(tx);
    const dryRun = input.dry_run === true;
    const created: z.output<typeof routineOut>[] = [];
    const existing: z.output<typeof routineOut>[] = [];
    for (const routine of picked(tx, input.name)) {
      const due = described(routine, tx.today, made);
      if (due.ticket !== null) {
        existing.push(due);
        continue;
      }
      if (dryRun) {
        created.push(due);
        continue;
      }
      const { ticket } = await ticketCreate.run(
        tx,
        ticketCreate.input.parse({
          title: routine.title,
          status: 'todo',
          ...(routine.type !== undefined && { type: routine.type }),
          ...(routine.priority !== undefined && { priority: routine.priority }),
          ...(routine.labels !== undefined && { labels: routine.labels }),
          ...(routine.assignee !== undefined && { assignee: routine.assignee }),
          ...(routine.body !== undefined && { description: routine.body }),
        }),
      );
      const origin = routineOrigin(routine.name, due.occurrence);
      tx.saveTicket({ ...ticket, origin });
      made.set(origin, ticket.id);
      created.push({ ...due, ticket: ticket.id });
    }
    return { today: tx.today, created, existing, dry_run: dryRun };
  },
});
