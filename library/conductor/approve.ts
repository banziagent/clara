/**
 * Approving a ticket and landing its work, as a person does it with `clara approve` or the
 * review room of `clara serve` (D9, D-115): one way, so the two can never differ.
 *
 * Everything that would stop the landing is found before the approval is recorded, so a
 * refusal changes nothing. Once recorded, the approval stands even when landing then fails
 * part way: the failure says so, and approving again lands what is left.
 */
import { fail } from '../errors.js';
import { isAgentActor } from '../model/ids.js';
import type { Ticket } from '../model/types.js';
import { execute, type Result, type Session } from '../ops/engine.js';
import { ticketGet } from '../ops/tickets.js';
import { ticketApprove } from '../ops/workflow.js';
import { reconcile } from './dispatch.js';
import { type Landed, type LandOptions, land, planLanding } from './land.js';
import { runStore } from './runs.js';

export interface Approval {
  /** The approval as recorded; none when the ticket was approved already and only landed. */
  result?: Result<{ ticket: Ticket }>;
  /** What landing did, when it was tried and finished. */
  landed?: Landed;
  /** Why landing failed after the approval was recorded. */
  failure?: unknown;
}

/** Refuses when a run on this machine is working the ticket: its worktree is in use. */
export async function refuseActiveRun(
  options: Pick<LandOptions, 'session' | 'env'>,
  id: string,
): Promise<void> {
  const { session, env } = options;
  if (session.local === undefined) return;
  // Runs a crash left behind end here first, so only a run still going is in the way.
  await reconcile(session, { env });
  const { runs } = await runStore(session.local, { env }).list();
  const going = runs.find((run) => run.ticket === id && run.state !== 'finished');
  if (going !== undefined) {
    throw fail(
      'RUN_ACTIVE',
      `${id} has a run going on this machine: ${going.id}, of agent:${going.agent}.`,
      `Wait for it to end, or stop it with \`clara stop ${id}\`, then try again.`,
      { ticket: id, run: going.id },
    );
  }
}

/**
 * Approves `options.ticket`, whose status is `status`, with `approve`, and lands it as
 * `conductor.on_approve` says. A ticket done already is landed again, for what a failure
 * left; one in any other status than review is only passed to `approve`, which refuses it.
 */
export async function approveAndLand(
  options: LandOptions,
  status: Ticket['status'],
  approve: () => Promise<Result<{ ticket: Ticket }>>,
): Promise<Approval> {
  const id = options.ticket;
  if (status === 'done') {
    const plan = await planLanding(options);
    if (plan.how === 'none') {
      throw fail(
        'APPROVE_STATUS',
        `${id} is approved already, and has nothing left to land: ${plan.why}`,
        `See what it handed in with \`clara review ${id}\`.`,
        { ticket: id, status: 'done' },
      );
    }
    await refuseActiveRun(options, id);
    return { landed: await land(options, plan) };
  }
  if (status !== 'in_review') return { result: await approve() };
  const plan = await planLanding(options);
  if (plan.how !== 'none') await refuseActiveRun(options, id);
  const result = await approve();
  try {
    return { result, landed: await land(options, plan) };
  } catch (failure) {
    return { result, failure };
  }
}

/** Who approves, on which board: a caller of the server. */
export interface Approver {
  session: Session;
  actor: string;
}

/** What approving through the server answers: the approval, and what landing did. */
export type ApproveAnswer = Result<{ ticket: Ticket; landed?: Landed }>;

/**
 * Approves as `clara serve`'s review room does, for the checkout at `place.root`: a person's
 * approval lands the work there, as `clara approve` does. An agent's approval, or input that is
 * not a ticket's, is passed to the operation as it is, which records or refuses it.
 */
export function landingApprover(place: Omit<LandOptions, 'session' | 'by' | 'ticket'>) {
  return async (caller: Approver, input: unknown): Promise<ApproveAnswer> => {
    const { session, actor } = caller;
    const plain = () => execute(ticketApprove, session, actor, input);
    const id = (input as { id?: unknown } | null)?.id;
    if (isAgentActor(actor) || typeof id !== 'string') return plain();
    const shown = await execute(ticketGet, session, actor, { id });
    const ticket = shown.value.ticket;
    const options: LandOptions = { ...place, session, by: actor, ticket: ticket.id };
    const { result, landed, failure } = await approveAndLand(options, ticket.status, plain);
    if (failure !== undefined) throw failure;
    if (result === undefined) {
      // Approved already, and landed now: the board itself did not change.
      return { ...shown, value: { ticket, ...(landed && { landed }) }, changed: false, events: [] };
    }
    return { ...result, value: { ...result.value, ...(landed && { landed }) } };
  };
}
