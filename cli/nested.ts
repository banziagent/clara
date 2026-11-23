/**
 * Who may start agents (D-157). A person may, and so may an agent working with a person in a
 * session of its own: it acts for them. An agent Clara started itself, for a run, may not: one
 * run starting the next would spend without a person ever choosing to, and without end.
 */
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import type { Context } from './run.js';

/** Refuses an agent inside a run Clara started, which `CLARA_RUN` or `CLARA_PLAN_RUN` in its environment marks. */
export async function refuseRunStartingRuns(context: Context, typed: string): Promise<void> {
  const run = context.io.env.CLARA_RUN || context.io.env.CLARA_PLAN_RUN;
  if (run === undefined || run === '') return;
  const by = await context.actor();
  if (!isAgentActor(by)) return;
  throw fail(
    'PERSON_ONLY',
    `${by} is working in a run Clara started (${run}), and a run does not start more agents.`,
    `Finish this ticket. The session that started the run can run \`${typed}\`.`,
    { actor: by, run },
  );
}
