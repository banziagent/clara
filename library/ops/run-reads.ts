/**
 * The runs on this machine, as `clara runs` and the browser's runs view read them (D8, D-115).
 * A run's record, its events and its questions live in `.clara/.local`, which is never
 * committed: each checkout sees the runs started there, and a board with no local folder, as
 * in the hosted app, has none to show.
 */
import { z } from 'zod';
import { askStore } from '../conductor/asks.js';
import { dailySpend, runStore } from '../conductor/runs.js';
import { ULID } from '../env.js';
import { fail } from '../errors.js';
import { askSchema } from '../model/ask.js';
import { isTicketId, normalizeTicketId } from '../model/ids.js';
import { runRecordSchema } from '../model/run.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;

/** The most events one `run.get` returns; `next` says where the rest start. */
export const RUN_EVENTS_PAGE = 500;

function runsHere(tx: Transaction) {
  if (tx.local === undefined) {
    throw fail(
      'NO_RUN',
      'Runs are kept on the machine that started them, and this board has no local folder here.',
      'Runs are kept in .clara/.local of a checkout where agents ran: look there, with `clara runs` or `clara serve`.',
    );
  }
  return { runs: runStore(tx.local), asks: askStore(tx.local) };
}

const daySchema = z.strictObject({
  ceiling: z.number(),
  spent: z.number(),
  reserved: z.number(),
  left: z.number(),
  frees: z.string().nullable(),
});

const logLineSchema = z.strictObject({
  ts: z.string(),
  attempt: z.number().int(),
  event: z.looseObject({ type: z.string() }),
});

export const runList = defineOperation({
  name: 'run.list',
  title: 'List the agent runs on this machine',
  description:
    'The runs started on this machine, newest first, each with its ticket, state or outcome, agent, attempts, limits and spend. Also what agents here spent in the last 24 hours against conductor.daily_budget_usd, and the questions runs still going wait on a person for. Name a ticket for its runs only. Runs are kept in .clara/.local, which is never committed, so each checkout sees its own.',
  input: z.strictObject({
    ticket: z.string().trim().min(1).max(40).optional(),
    limit: z.number().int().min(1).max(500).default(20),
  }),
  output: z.strictObject({
    runs: z.array(runRecordSchema),
    /** How many runs there are, with the ticket's filter, before the limit. */
    total: z.number().int().min(0),
    /** How many of those are still going. */
    going: z.number().int().min(0),
    day: daySchema,
    /** The questions of runs still going, oldest first within each run. */
    waiting: z.array(askSchema),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const store = runsHere(tx);
    const { runs: all, unreadable } = await store.runs.list();
    for (const key of unreadable) {
      tx.warn(`The run record ${key} could not be read; it was left alone.`);
    }
    let runs = all;
    if (input.ticket !== undefined) {
      let ticket = '';
      try {
        ticket = normalizeTicketId(input.ticket, tx.config.key);
      } catch {
        // Said below, with what a ticket id looks like.
      }
      if (!isTicketId(ticket)) {
        throw fail(
          'INVALID_ID',
          `"${input.ticket}" is not a ticket id.`,
          `Name a ticket as ${tx.config.key}-12, or as 12.`,
        );
      }
      runs = runs.filter((run) => run.ticket === ticket);
    }
    const going = runs.filter((one) => one.state !== 'finished');
    const waiting = [];
    for (const run of going) {
      waiting.push(...(await store.asks.waiting(run.id)));
    }
    return {
      runs: runs.slice(0, input.limit),
      total: runs.length,
      going: going.length,
      day: dailySpend(
        [...all, ...(await store.runs.planRuns())],
        tx.now,
        tx.config.conductor.daily_budget_usd,
      ),
      waiting,
    };
  },
});

export const runGet = defineOperation({
  name: 'run.get',
  title: 'Show what an agent did in a run',
  description: `One run on this machine: its record, and what its agent did, event by event: what it said, the tools it used, what it asked and was refused, and what each attempt spent. Events come from \`from\` on, at most ${RUN_EVENTS_PAGE} at a time, and \`next\` is where to ask from next, so a run still going can be followed. Also the questions it waits on a person for.`,
  input: z.strictObject({
    run: z.string().regex(ULID, 'must be a run id, a ULID'),
    from: z.number().int().min(0).default(0),
  }),
  output: z.strictObject({
    run: runRecordSchema,
    events: z.array(logLineSchema),
    /** The index to ask from next: the number of events read so far. */
    next: z.number().int().min(0),
    waiting: z.array(askSchema),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const store = runsHere(tx);
    const run = await store.runs.get(input.run);
    if (run === undefined) {
      throw fail(
        'NO_RUN',
        `No run on this machine has the id ${input.run}.`,
        'The runs view, and `clara runs`, list the runs here.',
        { run: input.run },
      );
    }
    const all = await store.runs.events(run.id);
    const events = all.slice(input.from, input.from + RUN_EVENTS_PAGE);
    return {
      run,
      events,
      next: Math.min(all.length, input.from + events.length),
      waiting: run.state === 'finished' ? [] : await store.asks.waiting(run.id),
    };
  },
});

export const runStop = defineOperation({
  name: 'run.stop',
  title: 'Ask a run on this machine to stop',
  description:
    'Asks the conductor of a run going on this machine to stop it, as `clara stop` does, and answers at once: the conductor interrupts the agent, ends it if it has not stopped after a few seconds, and records the run as stopped. The ticket stays with the agent, so starting it again carries on. A run whose process is gone is left to `clara stop`, which closes it as crashed.',
  input: z.strictObject({
    run: z.string().regex(ULID, 'must be a run id, a ULID'),
  }),
  output: z.strictObject({ run: runRecordSchema }),
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    tx.refuseInRun('stop runs');
    const store = runsHere(tx);
    const run = await store.runs.get(input.run);
    if (run === undefined) {
      throw fail(
        'NO_RUN',
        `No run on this machine has the id ${input.run}.`,
        'The runs view, and `clara runs`, list the runs here.',
        { run: input.run },
      );
    }
    if (run.state === 'finished') {
      throw fail(
        'NO_RUN',
        `The run ${run.id} of ${run.ticket} has ended already.`,
        'Its record in the runs view shows how it went.',
        { run: run.id, ticket: run.ticket },
      );
    }
    const machine = tx.machine;
    if (machine !== undefined && (run.host !== machine.host || !machine.alive(run.conductor_pid))) {
      throw fail(
        'NO_RUN',
        run.host === machine.host
          ? `The process running ${run.ticket}'s run is gone.`
          : `The run of ${run.ticket} is going on another machine, ${run.host}.`,
        `\`clara stop ${run.ticket}\` in a terminal on ${run.host} closes it.`,
        { run: run.id, ticket: run.ticket, host: run.host },
      );
    }
    await store.runs.requestStop(run.id, { by: tx.actor, at: tx.ts });
    return { run };
  },
});
