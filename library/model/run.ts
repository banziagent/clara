/**
 * A run: one agent working one ticket, from the moment Clara starts it to the moment it ends
 * in review, blocked or stopped (D8). The record lives on the machine that ran it, in
 * `.clara/.local/runs/<id>.json`, next to the run's events (`<id>.events.jsonl`) and the
 * agent's raw output with secrets masked (`<id>.log`). None of it is committed: the board
 * keeps only a `run_started` and a `run_finished` event per run, with the duration, the
 * spend and the outcome.
 *
 * A run is made of attempts. The first starts the agent, or resumes the session of the
 * ticket's last run when a question was answered or a reviewer asked for changes since (its
 * `why` says which); each later one resumes the same session because the checks failed.
 *
 * The record is local state, not a file format: no JSON Schema is published for it, and
 * `v` lets it change. A record that cannot be read is reported and left alone.
 */
import { z } from 'zod';
import { ULID } from '../env.js';
import {
  actorSchema,
  agentNameSchema,
  branchSchema,
  ticketIdSchema,
  timestampSchema,
} from './schemas.js';
import { PERMISSION_PROFILES } from './types.js';

/**
 * Where a run is. Only `finished` has an outcome. A run never waits: an agent's question ends
 * it as `blocked`, and the next dispatch resumes the session (D-103).
 */
export const RUN_STATES = ['running', 'checking', 'finished'] as const;
export type RunState = (typeof RUN_STATES)[number];

/**
 * How a run ended.
 *
 * A work run:
 * - `review`: the work passed its checks and waits for review.
 * - `blocked`: the agent asked a question, or the work failed its checks on every attempt.
 *
 * A review run, which gives a second opinion on work handed in (D-106):
 * - `approved`: the reviewer approved the work, and the ticket is done.
 * - `changes`: the reviewer sent the work back with a note.
 * - `commented`: the reviewer left its opinion as a comment, and the ticket waits for a person.
 *
 * Either:
 * - `failed`: the agent ended with an error of its own, or could not start.
 * - `limit`: a time, turn or spend limit stopped it.
 * - `stopped`: a person stopped it.
 * - `crashed`: the agent, or Clara, ended without saying how the work went.
 */
export const RUN_OUTCOMES = [
  'review',
  'approved',
  'changes',
  'commented',
  'blocked',
  'failed',
  'limit',
  'stopped',
  'crashed',
] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

/** Why a run exists: to do a ticket's work, or to give a second opinion on it. */
export const RUN_PURPOSES = ['work', 'review'] as const;
export type RunPurpose = (typeof RUN_PURPOSES)[number];

/** Why an attempt started. */
export const ATTEMPT_REASONS = ['start', 'checks', 'answer', 'changes'] as const;
export type AttemptReason = (typeof ATTEMPT_REASONS)[number];

const count = z.number().int().min(0);
const dollars = z.number().min(0);

const gateShape = {
  name: z.string().min(1).max(100),
  passed: z.boolean(),
  exit_code: z.number().int().nullable(),
  duration_ms: count,
  tail: z.string().max(4000),
};

const usageShape = {
  cost_usd: dollars,
  input_tokens: count,
  output_tokens: count,
  turns: count,
};

const attemptShape = {
  n: z.number().int().min(1),
  why: z.enum(ATTEMPT_REASONS),
  started: timestampSchema,
  ended: timestampSchema.nullable(),
  /**
   * The agent's exit code; `null` while it runs, or when it was ended by force: by a signal, or
   * on Windows by taskkill, which leaves an exit code of its own.
   */
  exit_code: z.number().int().nullable(),
  /** The worktree's commit when the attempt ended. The gates ran on this one. */
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullable(),
  gates: z.array(z.strictObject(gateShape)),
  /** This attempt's share of the spend, when the agent reports it. */
  cost_usd: dollars,
};

const runShape = {
  v: z.literal(1),
  id: z.string().regex(ULID, 'must be a ULID'),
  purpose: z.enum(RUN_PURPOSES),
  ticket: ticketIdSchema,
  /** The agent's profile name, as in `agent:<name>`. */
  agent: agentNameSchema,
  adapter: z.string().min(1).max(40),
  model: z.string().min(1).max(200).nullable(),
  permissions: z.enum([...PERMISSION_PROFILES, 'read-only']),
  /** Who asked for the run. */
  by: actorSchema,
  branch: branchSchema,
  base: branchSchema,
  /** The worktree, an absolute path under `CLARA_HOME`. */
  worktree: z.string().min(1).max(4096),
  /** The agent's session, once known. Resuming continues it. */
  session: z.string().min(1).max(200).nullable(),
  state: z.enum(RUN_STATES),
  outcome: z.enum(RUN_OUTCOMES).nullable(),
  /** One sentence for a person: why it ended as it did. */
  reason: z.string().max(2000).nullable(),
  started: timestampSchema,
  ended: timestampSchema.nullable(),
  /** The process running the conductor for this run, to find runs a crash left behind. */
  host: z.string().max(255),
  conductor_pid: z.number().int().min(0),
  /** The agent's process while one runs. */
  agent_pid: z.number().int().min(0).nullable(),
  attempts: z.array(z.strictObject(attemptShape)),
  usage: z.strictObject(usageShape),
  /** The session's spend as the agent last reported it, resumes included. */
  session_cost_usd: dollars,
  limits: z.strictObject({
    max_minutes: z.number().positive(),
    max_turns: z.number().int().min(1),
    max_budget_usd: dollars,
  }),
  /** How many events are in the run's event log. */
  events: count,
};

export const runRecordSchema = z.strictObject(runShape);
export type RunRecord = z.infer<typeof runRecordSchema>;
export type RunAttempt = RunRecord['attempts'][number];
export type RunUsage = RunRecord['usage'];

/** A line of `<id>.events.jsonl`: one normalised event, when it came, and from which attempt. */
export interface RunLogLine {
  ts: string;
  attempt: number;
  event: Record<string, unknown> & { type: string };
}

/** Where a run's files live in the local store. */
export const RUNS_PREFIX = 'runs';
export const runKeys = (id: string) => ({
  record: `${RUNS_PREFIX}/${id}.json`,
  events: `${RUNS_PREFIX}/${id}.events.jsonl`,
  log: `${RUNS_PREFIX}/${id}.log`,
  /** A request to stop the run, from another terminal, which the process running it looks for. */
  stop: `${RUNS_PREFIX}/${id}.stop`,
});

/** Names the run working a ticket on this machine, so two can never start at once. */
export const liveKey = (ticket: string) => `live/${ticket}`;

/**
 * How a plan run ended (D-120):
 * - `proposed`: the agent proposed a plan, which waits for a person.
 * - `answered`: the agent answered the question it was asked (`clara ask`).
 * - `none`: the agent ended without proposing one, or without an answer; its last words say why.
 * - `failed`, `limit`, `stopped`, `crashed`: as for any run.
 */
export const PLAN_RUN_OUTCOMES = [
  'proposed',
  'answered',
  'none',
  'failed',
  'limit',
  'stopped',
  'crashed',
] as const;
export type PlanRunOutcome = (typeof PLAN_RUN_OUTCOMES)[number];

/**
 * What a plan run is for: a plan from the idea (`clara plan`), a ticket split into smaller ones
 * (`clara split`), sizes for tickets (`clara estimate`), rewritten descriptions and acceptance
 * criteria for tickets written by hand (`clara refine`), each proposed as a plan, or an answer
 * to a question about the project (`clara ask`), which proposes nothing.
 */
export const PLAN_RUN_PURPOSES = ['plan', 'split', 'estimate', 'refine', 'ask'] as const;
export type PlanRunPurpose = (typeof PLAN_RUN_PURPOSES)[number];

/**
 * A plan run: one read-only agent run in the repository that proposes a plan (`clara plan`,
 * `clara split`, `clara estimate`) or answers a question (`clara ask`).
 * It works no ticket and has no branch or worktree, so it is a record of its own, in
 * `.clara/.local/plan-runs/<id>.json`; its events and output sit beside a run's, under
 * `runs/`. What it spends counts towards the day's ceiling with every other run's. The board
 * gets no event for it: the plan is local until a person applies it, and `plan_applied` then
 * says so.
 */
export const planRunSchema = z.strictObject({
  v: z.literal(1),
  id: z.string().regex(ULID, 'must be a ULID'),
  purpose: z.enum(PLAN_RUN_PURPOSES),
  /** True for `clara plan --update`: the idea held against the tickets already there. */
  update: z.boolean(),
  /** The tickets a split or an estimate is about. */
  tickets: z.array(ticketIdSchema).max(100).optional(),
  agent: agentNameSchema,
  adapter: z.string().min(1).max(40),
  model: z.string().min(1).max(200).nullable(),
  by: actorSchema,
  session: z.string().min(1).max(200).nullable(),
  state: z.enum(['running', 'finished']),
  outcome: z.enum(PLAN_RUN_OUTCOMES).nullable(),
  reason: z.string().max(2000).nullable(),
  /** The plan it proposed, once it has. */
  plan: z.string().regex(ULID).nullable(),
  started: timestampSchema,
  ended: timestampSchema.nullable(),
  host: z.string().max(255),
  conductor_pid: z.number().int().min(0),
  agent_pid: z.number().int().min(0).nullable(),
  usage: z.strictObject(usageShape),
  limits: runShape.limits,
  events: count,
});
export type PlanRunRecord = z.infer<typeof planRunSchema>;

export const PLAN_RUNS_PREFIX = 'plan-runs';
export const planRunKey = (id: string) => `${PLAN_RUNS_PREFIX}/${id}.json`;
/** The slot a plan run holds, so two never go at once on one machine; never a ticket's. */
export const PLAN_SLOT = 'plan';

/** A run record from its JSON, or `undefined` when it cannot be read as one. */
export function parseRunRecord(text: string): RunRecord | undefined {
  try {
    const parsed = runRecordSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
