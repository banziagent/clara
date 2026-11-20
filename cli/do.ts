/**
 * `clara do "<task>"`: creates a ticket and starts an agent on it, in one step. It is
 * `clara add` and then `clara start`, with nothing of its own in between: the ticket is
 * created as `add` creates it, and started as `start` starts it, behind the same trust, WIP
 * and routing checks. When starting is refused, the ticket stays on the board, and the
 * refusal says what stopped it and how to start it once that is fixed.
 */
import type { ClaraError } from '../library/errors.js';
import { fail, isClaraError } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import type { Ticket } from '../library/model/types.js';
import { findOperation } from '../library/ops/registry.js';
import { ticketLine } from './print.js';
import type { Context } from './run.js';
import { runStart } from './start.js';

/** The flags of `clara do` that are `clara start`'s, not the new ticket's. */
const START_FLAGS = ['agent', 'model'] as const;

export async function runDo(context: Context, input: Record<string, unknown>): Promise<number> {
  const by = await context.actor();
  if (isAgentActor(by)) {
    // Refused before anything is created: an agent may add the ticket, but only a person
    // starts another agent on it.
    throw fail(
      'PERSON_ONLY',
      'Only a person starts an agent on a ticket.',
      'Create the ticket with clara add, and ask a person on this machine to start it.',
      { actor: by },
    );
  }
  if (context.io.self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agent.',
      'Run clara do from the clara command itself.',
    );
  }

  const create: Record<string, unknown> = { ...input };
  for (const key of START_FLAGS) delete create[key];
  const { value } = await context.call<{ ticket: Ticket }>(
    findOperation('ticket.create') as Parameters<Context['call']>[0],
    create,
  );
  const { id } = value.ticket;
  if (!context.globals.json) {
    context.out(
      context.globals.quiet ? [id] : [`Created ${ticketLine(context.printer, value.ticket)}`],
    );
  }

  try {
    return await runStart(context, {
      id,
      ...(typeof input.agent === 'string' && { agent: input.agent }),
      ...(typeof input.model === 'string' && { model: input.model }),
    });
  } catch (error) {
    if (!isClaraError(error)) throw error;
    throw notStarted(error, id);
  }
}

/**
 * A refusal to start, said of the ticket that was created all the same: what stopped it, what
 * to do about it, and the command that starts it once that is done.
 */
function notStarted(error: ClaraError, id: string): ClaraError {
  return fail(
    error.code,
    `Created ${id}, but did not start it: ${error.message}`,
    `${error.hint} Then start it with clara start ${id}.`,
    { ...error.details, ticket: id, created: true },
  );
}
