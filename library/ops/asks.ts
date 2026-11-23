/**
 * The approval bridge (D8, D-107). An agent in a guarded run wants a tool its rules do not
 * allow; its CLI asks Clara, Clara asks a person, and the agent waits. The question and its
 * answer stay on the machine running the run (`.clara/.local/asks/`), like the run itself: the
 * board changes only when the work does.
 */
import { z } from 'zod';
import { askStore } from '../conductor/asks.js';
import { redact } from '../conductor/redact.js';
import { runStore } from '../conductor/runs.js';
import { isoSeconds, ULID } from '../env.js';
import { fail } from '../errors.js';
import {
  ASK_MINUTES,
  type Ask,
  type AskAnswer,
  askInput,
  askSchema,
  MAX_WAITING_ASKS,
} from '../model/ask.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

/** How often a waiting agent looks for its answer. */
export const ASK_POLL_MS = 1000;

const runIdIn = z.string().regex(ULID, 'must be a run id, a ULID');
const askIdIn = z.string().regex(ULID, 'must be a question id, a ULID');

function local(tx: Transaction) {
  if (tx.local === undefined) {
    throw fail(
      'NO_RUN',
      'Runs and their questions live on the machine running them, and this board has none here.',
      'Ask on the machine that started the run.',
    );
  }
  return tx.local;
}

const DENIED_FOR_GOOD =
  'Do the work another way, or block the ticket with `clara block` and say what you need.';

/** What the agent is told about an answer. */
export function answerMessage(answer: AskAnswer): string {
  if (answer.by === 'system') return `${answer.note ?? 'It is denied.'} ${DENIED_FOR_GOOD}`;
  const said = answer.note === null ? '' : ` They said: ${answer.note}`;
  return answer.allow ? `${answer.by} allowed it.${said}` : `${answer.by} denied it.${said}`;
}

/** Why no one answered. */
export const NO_ANSWER = `No one answered in ${ASK_MINUTES} minutes, so it is denied.`;
export const RUN_ENDED = 'The run ended before anyone answered, so it is denied.';

const askedOut = z.strictObject({
  allow: z.boolean(),
  /** For the agent: who answered, what they said, and what to do when denied. */
  message: z.string(),
  /** The question, or null when it was denied before anyone was asked. */
  ask: askSchema.nullable(),
});

export const runAsk = defineOperation({
  name: 'run.ask',
  title: 'Ask a person to allow a tool',
  description: `Puts a tool the run's rules do not allow to a person, and waits for the answer: up to ${ASK_MINUTES} minutes, then it is denied. Only the agent of a run Clara started on this machine can ask, and a read-only run asks for nothing.`,
  // The agent's CLI writes these fields, not the model: whatever else it sends is let go.
  input: z.object({
    run: runIdIn,
    tool_name: z.string().trim().min(1).max(200),
    input: z.record(z.string(), z.unknown()).optional(),
    tool_use_id: z.string().max(200).optional(),
  }),
  output: askedOut,
  callers: ['agent'],
  doors: ['mcp'],
  readOnly: false,
  async run(tx, input) {
    const store = local(tx);
    const runs = runStore(store);
    const asks = askStore(store);
    const record = await runs.get(input.run);
    if (record === undefined || record.state !== 'running') {
      throw fail(
        'NO_RUN',
        `Run ${input.run} is not going on this machine.`,
        'Only an agent in a run Clara started can ask a person.',
      );
    }
    if (tx.actor !== `agent:${record.agent}`) {
      throw fail(
        'NOT_HOLDER',
        `Run ${input.run} is agent:${record.agent}'s, not ${tx.actor}'s.`,
        'Ask only in your own run.',
      );
    }
    if (record.permissions === 'read-only') {
      return {
        allow: false,
        message: 'A read-only run changes nothing, so it asks for nothing. Do without it.',
        ask: null,
      };
    }
    if ((await asks.waiting(record.id)).length >= MAX_WAITING_ASKS) {
      return {
        allow: false,
        message: `This run has ${MAX_WAITING_ASKS} questions waiting already, so this one is denied. ${DENIED_FOR_GOOD}`,
        ask: null,
      };
    }

    const asked: Ask = {
      v: 1,
      id: tx.env.ids.event(),
      run: record.id,
      ticket: record.ticket,
      agent: tx.actor,
      tool: input.tool_name,
      input: askInput(input.input, (text) => redact(text)),
      asked: tx.ts,
      answer: null,
    };
    await asks.add(asked);

    const deadline = tx.now.getTime() + ASK_MINUTES * 60_000;
    for (;;) {
      const now = await asks.get(record.id, asked.id);
      if (now === undefined) {
        return {
          allow: false,
          message: 'The question was taken away, so it is denied.',
          ask: null,
        };
      }
      if (now.answer !== null) {
        return { allow: now.answer.allow, message: answerMessage(now.answer), ask: now };
      }
      const run = await runs.get(record.id);
      const time = tx.env.clock.now();
      const why =
        run?.state !== 'running' ? RUN_ENDED : time.getTime() >= deadline ? NO_ANSWER : undefined;
      if (why !== undefined) {
        const closing: AskAnswer = { allow: false, by: 'system', at: isoSeconds(time), note: why };
        // A person may answer in the same moment: then theirs stands.
        const result = await asks.answer(record.id, asked.id, closing);
        const final = result?.ask.answer ?? closing;
        return { allow: final.allow, message: answerMessage(final), ask: result?.ask ?? null };
      }
      await tx.sleep(ASK_POLL_MS);
    }
  },
});

/** The run asked because its rules do not allow the tool, so its agent does not answer itself. */
function ownAsk(tx: Transaction, ticket: string): never {
  throw fail(
    'PERSON_ONLY',
    `${tx.actor} works on ${ticket}, so it cannot answer what its own run asked.`,
    'Wait for the answer. The person, or the agent working with them, answers it.',
    { ticket },
  );
}

export const runAnswer = defineOperation({
  name: 'run.answer',
  title: 'Answer a run that asked to use a tool',
  description:
    'Allows or denies what the agent working a ticket asked to do: the oldest question still waiting, or the one named. Answered on the machine running the run, by a person or by an agent working with them, never by the agent the run started (D-157).',
  input: z.strictObject({
    id: idIn,
    allow: z.boolean(),
    ask: askIdIn.optional(),
    note: z.string().trim().min(1).max(2000).optional(),
  }),
  output: z.strictObject({
    ask: askSchema,
    /** Questions of the run still waiting after this one. */
    waiting: z.number().int().min(0),
  }),
  callers: ['person', 'agent'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    tx.refuseInRun('answer what runs ask');
    const ticket = tx.ticket(input.id);
    if (tx.isAgent && ticket.assignee === tx.actor) ownAsk(tx, ticket.id);
    const store = local(tx);
    const asks = askStore(store);
    const holder = await runStore(store).holder(ticket.id);
    const waiting = holder === undefined ? [] : await asks.waiting(holder.run);
    const chosen =
      input.ask === undefined ? waiting[0] : waiting.find((ask) => ask.id === input.ask);
    if (holder === undefined || chosen === undefined) {
      const named = input.ask === undefined ? '' : ` ${input.ask}`;
      throw fail(
        'NO_ASK',
        `No question${named} from a run on ${ticket.id} is waiting for an answer.`,
        '`clara runs` shows the runs going on this machine, and what they ask.',
      );
    }
    if (tx.isAgent && chosen.agent === tx.actor) ownAsk(tx, ticket.id);
    const answer: AskAnswer = {
      allow: input.allow,
      by: tx.actor,
      at: tx.ts,
      note: input.note ?? null,
    };
    const result = await asks.answer(holder.run, chosen.id, answer);
    if (result === undefined || !result.taken) {
      const first = result?.ask.answer;
      throw fail(
        'NO_ASK',
        first === undefined || first === null
          ? `The question ${chosen.id} on ${ticket.id} is gone.`
          : `The question ${chosen.id} on ${ticket.id} was answered first: ${first.allow ? 'allowed' : 'denied'} by ${first.by}.`,
        '`clara runs` shows the runs going on this machine, and what they ask.',
      );
    }
    return { ask: result.ask, waiting: waiting.length - 1 };
  },
});
