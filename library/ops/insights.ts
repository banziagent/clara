/**
 * What the log says about how work goes (D11, D-118): flow, a forecast of when the work left
 * will be done, how each agent and model did, and the board as it stood at any past moment.
 * All of it is arithmetic over the shared event log; nothing here calls a model or keeps a
 * copy of anything.
 */
import { z } from 'zod';
import { DAY, flowReport, MAX_FLOW_DAYS } from '../insights/flow.js';
import {
  DEFAULT_HISTORY_DAYS,
  DEFAULT_SEED,
  DEFAULT_TRIALS,
  dailyThroughput,
  forecast,
} from '../insights/forecast.js';
import { ticketHistories } from '../insights/history.js';
import { type Scorecard, scorecard } from '../insights/scorecard.js';
import { WAY, workReport } from '../insights/work.js';
import { boardThen, earlyWarning, momentOf } from '../log/replay.js';
import { activeSprintOf } from '../model/board.js';
import { ticketNumber } from '../model/ids.js';
import { type Sprint, STATUSES, type Ticket } from '../model/types.js';
import { queryTickets, sprintIn } from './common.js';
import { defineOperation } from './define.js';
import { DURATION } from './project.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

const days = z.number().nullable();
const spreadOut = z.object({ count: z.number(), p50: days, p85: days, p95: days });
const flowDayOut = z.object({
  date: z.string(),
  backlog: z.number(),
  todo: z.number(),
  in_progress: z.number(),
  blocked: z.number(),
  in_review: z.number(),
  done: z.number(),
});

// -----------------------------------------------------------------------------------------
// Flow
// -----------------------------------------------------------------------------------------

export const insightsFlow = defineOperation({
  name: 'insights.flow',
  title: 'Measure how work flows',
  description:
    'How work moved over recent days, read from the log: tickets and points done, done a week, cycle time (first in progress to done) and lead time (created to done), time in review and blocked, each as the 50th, 85th and 95th percentile in days; the work in progress now; the velocity of closed sprints; and the tickets in each status at the end of each day.',
  input: z.strictObject({
    days: z.number().int().min(1).max(MAX_FLOW_DAYS).default(28),
  }),
  output: z.object({
    from: z.string(),
    to: z.string(),
    days: z.number(),
    done: z.number(),
    points_done: z.number(),
    per_week: z.number(),
    weeks: z.array(z.object({ week: z.string(), done: z.number(), points: z.number() })),
    cycle_time: spreadOut,
    lead_time: spreadOut,
    review_time: spreadOut,
    blocked_time: spreadOut,
    wip: z.number(),
    flow: z.array(flowDayOut),
    velocity: z.array(
      z.object({
        sprint: z.string(),
        name: z.string(),
        committed: z.number(),
        done: z.number(),
        tickets: z.number(),
        tickets_done: z.number(),
      }),
    ),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const events = await tx.allEvents();
    return flowReport({
      histories: ticketHistories(events),
      events,
      sprints: [...tx.sprints().values()],
      days: input.days,
      now: tx.now,
    });
  },
});

// -----------------------------------------------------------------------------------------
// How the work went
// -----------------------------------------------------------------------------------------

export const insightsWork = defineOperation({
  name: 'insights.work',
  title: 'Measure how the work went',
  description:
    'How the work itself went over recent days, read from the log: how many tickets done were sent back and how often, how long the tickets done spent in each status on the way (in progress, blocked, in review), how long each size of estimate took from first in progress to done, how far the last closed sprints moved from what they started with and what they handed back, and, for each model and effort the chats ran on, the chats started, the tickets they finished, the share approved the first time and the hours they were open; the hours each ticket done waited for a person (in review, blocked, and its chats waiting for the next prompt); and the tokens the chats and runs reported, per ticket done, each week and for each model. A chat reports time and tokens, not money: the tokens are what Claude Code wrote down for each message, never an estimate. Durations are the 50th, 85th and 95th percentile in hours.',
  input: z.strictObject({
    days: z.number().int().min(1).max(MAX_FLOW_DAYS).default(28),
  }),
  output: z.object({
    from: z.string(),
    to: z.string(),
    days: z.number(),
    rework: z.object({
      done: z.number(),
      sent_back: z.number(),
      rounds: z.number(),
      rate: z.number().nullable(),
    }),
    status_time: z.object(
      Object.fromEntries(WAY.map((status) => [status, spreadOut])) as Record<
        (typeof WAY)[number],
        typeof spreadOut
      >,
    ),
    estimates: z.array(z.object({ points: z.number(), cycle_time: spreadOut })),
    sprints: z.array(
      z.object({
        sprint: z.string(),
        name: z.string(),
        committed: z.number(),
        at_close: z.number(),
        done: z.number(),
        returned: z.number(),
      }),
    ),
    chats: z.array(
      z.object({
        model: z.string().nullable(),
        effort: z.string().nullable(),
        chats: z.number(),
        done: z.number(),
        judged: z.number(),
        first_pass: z.number(),
        first_pass_rate: z.number().nullable(),
        hours: spreadOut,
      }),
    ),
    waiting: spreadOut,
    tokens: z.object({
      per_ticket: spreadOut,
      weeks: z.array(
        z.object({
          week: z.string(),
          models: z.record(z.string(), z.number()),
          total: z.number(),
        }),
      ),
      models: z.array(
        z.object({
          model: z.string(),
          chats: z.number(),
          runs: z.number(),
          input: z.number(),
          output: z.number(),
          cache_read: z.number(),
          cache_write: z.number(),
          total: z.number(),
        }),
      ),
    }),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const events = await tx.allEvents();
    return workReport({
      histories: ticketHistories(events),
      events,
      sprints: [...tx.sprints().values()],
      days: input.days,
      now: tx.now,
    });
  },
});

// -----------------------------------------------------------------------------------------
// Forecast
// -----------------------------------------------------------------------------------------

const pointOut = z.object({ days: z.number().nullable(), date: z.string().nullable() });

export const insightsForecast = defineOperation({
  name: 'insights.forecast',
  title: 'Forecast when work will be done',
  description:
    'When the work left is likely to be done, from a Monte Carlo simulation over the tickets done each day of recent history: the dates by which 50, 80 and 95 percent of simulated futures finished. The work is a sprint, the open tickets a query matches, or both; without either, the active sprint, else every open ticket outside the backlog. Epics are not counted as work. A sprint with an end date also gets the chance of finishing by it. The random draws are seeded, so the same log, seed and day give the same dates.',
  input: z.strictObject({
    sprint: sprintIn.optional(),
    query: z.string().trim().min(1, 'must not be empty').max(500).optional(),
    history_days: z.number().int().min(1).max(MAX_FLOW_DAYS).default(DEFAULT_HISTORY_DAYS),
    trials: z.number().int().min(100).max(100_000).default(DEFAULT_TRIALS),
    seed: z
      .number()
      .int()
      .min(0)
      .max(2 ** 32 - 1)
      .default(DEFAULT_SEED),
  }),
  output: z.object({
    scope: z.string(),
    sprint: z.string().optional(),
    query: z.string().optional(),
    /** The tickets left, by id. */
    left: z.array(z.string()),
    forecast: z.union([
      z.object({
        remaining: z.number(),
        history_days: z.number(),
        done_in_history: z.number(),
        trials: z.number(),
        seed: z.number(),
        p50: pointOut,
        p80: pointOut,
        p95: pointOut,
        by: z.object({ date: z.string(), chance: z.number() }).optional(),
      }),
      z.object({
        remaining: z.number(),
        history_days: z.number(),
        done_in_history: z.number(),
        cannot: z.string(),
      }),
    ]),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    tx.warnUnreadable();
    let sprint: Sprint | undefined;
    if (input.sprint !== undefined) sprint = tx.sprint(input.sprint);
    else if (input.query === undefined) sprint = activeSprintOf(tx.sprints().values());
    let pool: Ticket[] =
      input.query === undefined ? [...tx.liveTickets().values()] : queryTickets(tx, input.query);
    if (sprint !== undefined) pool = pool.filter((ticket) => ticket.sprint === sprint.id);
    else if (input.query === undefined) pool = pool.filter((ticket) => ticket.status !== 'backlog');
    const left = pool
      .filter((ticket) => ticket.status !== 'done' && ticket.type !== 'epic')
      .map((ticket) => ticket.id)
      .sort((a, b) => ticketNumber(a) - ticketNumber(b));
    const scope =
      sprint === undefined
        ? input.query === undefined
          ? 'the open work outside the backlog'
          : `the tickets matching "${input.query}"`
        : `${input.query === undefined ? '' : `the tickets matching "${input.query}" in `}sprint ${sprint.id}, ${sprint.name}`;
    const events = await tx.allEvents();
    const daily = dailyThroughput(ticketHistories(events), input.history_days, tx.now);
    return {
      scope,
      ...(sprint !== undefined && { sprint: sprint.id }),
      ...(input.query !== undefined && { query: input.query }),
      left,
      forecast: forecast({
        daily,
        remaining: left.length,
        now: tx.now,
        trials: input.trials,
        seed: input.seed,
        ...(sprint?.end !== undefined && sprint.status !== 'closed' && { by: sprint.end }),
      }),
    };
  },
});

// -----------------------------------------------------------------------------------------
// Scorecard
// -----------------------------------------------------------------------------------------

const UNIT_MS = { m: 60_000, h: 3_600_000, d: DAY, w: 7 * DAY } as const;

export const insightsScorecard = defineOperation({
  name: 'insights.scorecard',
  title: 'Score each agent and model',
  description:
    'How each agent did, per agent and model, read from the log: work handed in and finished, the share approved the first time it was judged, average hours from the claim to the approved hand-in, runs and their spend, spend per finished ticket and per point. Also every hand-in with its verdict, the outcome-labelled rows a model router can learn from. Only agents are scored.',
  input: z.strictObject({
    since: z
      .string()
      .regex(DURATION, 'must be a whole number and m, h, d or w, such as 24h or 3d')
      .optional(),
  }),
  output: z.object({
    since: z.string().optional(),
    rows: z.array(
      z.object({
        agent: z.string(),
        model: z.string().nullable(),
        handed_in: z.number(),
        finished: z.number(),
        judged: z.number(),
        first_pass: z.number(),
        first_pass_rate: z.number().nullable(),
        avg_hours: z.number().nullable(),
        runs: z.number(),
        spend_usd: z.number(),
        avg_spend_usd: z.number().nullable(),
        spend_per_point: z.number().nullable(),
      }),
    ),
    hand_ins: z.array(
      z.object({
        ticket: z.string(),
        agent: z.string(),
        model: z.string().nullable(),
        handed_in: z.string(),
        attempt: z.number(),
        verdict: z.enum(['approved', 'changes_requested', 'rejected']).optional(),
        judged: z.string().optional(),
        judged_by: z.string().optional(),
        hours: z.number().optional(),
        runs: z.number(),
        spend_usd: z.number(),
        points: z.number().optional(),
      }),
    ),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input): Promise<Scorecard & { since?: string }> {
    const events = await tx.allEvents();
    if (input.since === undefined) return scorecard(events);
    const unit = input.since.slice(-1) as keyof typeof UNIT_MS;
    const since = tx.now.getTime() - Number(input.since.slice(0, -1)) * UNIT_MS[unit];
    return { since: input.since, ...scorecard(events, { since }) };
  },
});

// -----------------------------------------------------------------------------------------
// The board at a past moment
// -----------------------------------------------------------------------------------------

export const boardAt = defineOperation({
  name: 'board.at',
  title: 'Show the board at a past moment',
  description:
    'Replays the log up to a moment and returns every ticket that existed then and was not archived: its status, title, assignee, sprint and points as they were. A date alone means the end of that day, in UTC. Also the first and last moments the log covers, the range there is to look back over.',
  input: z.strictObject({
    at: z
      .string()
      .trim()
      .refine(
        (text) => momentOf(text) !== undefined,
        'must be a date such as 2026-11-12 or a time with a zone such as 2026-11-12T15:00:00Z',
      ),
  }),
  output: z.object({
    at: z.string(),
    first: z.string().nullable(),
    last: z.string().nullable(),
    tickets: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: z.enum(STATUSES),
        assignee: z.string().optional(),
        sprint: z.string().optional(),
        points: z.number().optional(),
      }),
    ),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  async run(tx, input) {
    const moment = momentOf(input.at) as number;
    // The log names every ticket it creates; a ticket only `doctor` recorded may not be.
    const { board, early } = boardThen(
      await tx.allEvents(),
      moment,
      (id) => tx.liveTickets().get(id)?.title ?? tx.archivedTickets().get(id)?.title,
    );
    if (early && board.first !== null) tx.warn(earlyWarning(board.first));
    return board;
  },
});
