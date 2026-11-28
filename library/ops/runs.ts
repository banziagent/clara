/**
 * What the board keeps of a run (D8, D-103): one `run_started` and one `run_finished` event.
 * The run itself, its attempts, its agent's output and its spend in detail, stays on the
 * machine that ran it (`.clara/.local/runs/`). Only the conductor writes these, so no door
 * offers them.
 */
import { z } from 'zod';
import { redact } from '../conductor/redact.js';
import { ULID } from '../env.js';
import { RUN_OUTCOMES, RUN_PURPOSES } from '../model/run.js';
import { agentNameSchema, branchSchema } from '../model/schemas.js';
import { idIn, ticketResult } from './common.js';
import { defineOperation } from './define.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;

const runIdIn = z.string().regex(ULID, 'must be a run id, a ULID');
const modelIn = z.string().min(1).max(200);

export const runStart = defineOperation({
  name: 'run.start',
  title: 'Record that a run started',
  description:
    'Records on the board that an agent started, or went back to, work on a ticket, or started to review it.',
  input: z.strictObject({
    id: idIn,
    run: runIdIn,
    /** The agent's name, without `agent:`. */
    agent: agentNameSchema,
    adapter: z.string().min(1).max(40),
    model: modelIn.optional(),
    branch: branchSchema,
    /** True when the run carries on the session of the ticket's last run. */
    resumes: z.boolean().optional(),
    /** Why the run exists. A work run when left out. */
    purpose: z.enum(RUN_PURPOSES).optional(),
  }),
  output: ticketResult,
  callers: PEOPLE_AND_AGENTS,
  doors: [],
  readOnly: false,
  run(tx, input) {
    const ticket = tx.ticket(input.id);
    tx.emit('run_started', {
      ticket: ticket.id,
      data: {
        run: input.run,
        agent: `agent:${input.agent}`,
        adapter: input.adapter,
        ...(input.model !== undefined && { model: input.model }),
        branch: input.branch,
        ...(input.resumes === true && { resumes: true }),
        ...(input.purpose === 'review' && { purpose: 'review' }),
      },
    });
    return { ticket };
  },
});

export const runFinish = defineOperation({
  name: 'run.finish',
  title: 'Record how a run ended',
  description:
    'Records on the board how a run ended, how long it took, and the money and tokens it spent.',
  input: z.strictObject({
    id: idIn,
    run: runIdIn,
    agent: agentNameSchema,
    outcome: z.enum(RUN_OUTCOMES),
    duration_s: z.number().int().min(0),
    cost_usd: z.number().min(0),
    input_tokens: z.number().int().min(0).optional(),
    output_tokens: z.number().int().min(0).optional(),
    attempts: z.number().int().min(0),
    reason: z.string().trim().min(1).max(2000).optional(),
  }),
  output: ticketResult,
  callers: PEOPLE_AND_AGENTS,
  doors: [],
  readOnly: false,
  run(tx, input) {
    const ticket = tx.ticket(input.id);
    tx.emit('run_finished', {
      ticket: ticket.id,
      data: {
        run: input.run,
        agent: `agent:${input.agent}`,
        outcome: input.outcome,
        duration_s: input.duration_s,
        // Cents are what a person reads; more digits are noise in a committed log.
        cost_usd: Math.round(input.cost_usd * 10_000) / 10_000,
        // What the agent reported (D-176); an agent that reports none leaves them out.
        ...((input.input_tokens ?? 0) + (input.output_tokens ?? 0) > 0 && {
          tokens: { input: input.input_tokens ?? 0, output: input.output_tokens ?? 0 },
        }),
        attempts: input.attempts,
        // The log is committed: a reason quoting an agent's output keeps no secret in it.
        ...(input.reason !== undefined && { reason: redact(input.reason) }),
      },
    });
    return { ticket };
  },
});
