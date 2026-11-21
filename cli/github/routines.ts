/**
 * The Action's `routines` mode (D14), on a schedule: the tickets the board's routines are due,
 * made and committed to the base branch as the Actions bot, with the merge rules applied as
 * `sync` applies them. Each ticket carries its occurrence, so a run that comes twice in a day
 * makes nothing twice. One that races `clara work` on someone's machine, each making the
 * ticket before pulling the other's, leaves two after the merge: `clara doctor` names the later
 * one and `doctor --fix` archives it while nobody has started it (D-143).
 */
import { currentBranch } from '../../library/git/repo.js';
import { loadBoard } from '../../library/ops/load.js';
import { type AnyOperation, findOperation } from '../../library/ops/registry.js';
import type { Context } from '../run.js';
import { type ActionsRun, addSummary, refBranch, setOutput } from './actions.js';
import { markdownCode, markdownText } from './markdown.js';
import { syncAndPush } from './sync.js';

interface Made {
  name: string;
  title: string;
  occurrence: string;
  ticket: string | null;
}

export async function routinesMode(context: Context, run: ActionsRun): Promise<number> {
  const say = (line: string) => {
    if (!context.globals.json) context.out([line]);
  };
  const skip = (why: string): number => {
    setOutput(run, 'committed', '');
    setOutput(run, 'created', '');
    if (context.globals.json) context.json({ ran: false, why, committed: null, created: [] });
    else context.out([why]);
    return 0;
  };

  const config = (await loadBoard(context.session().storage)).config;
  if (config.routines.length === 0) {
    return skip('Nothing to do: the board has no routines.');
  }
  // The branch checked out, not the one the run was started for: a schedule runs for the
  // repository's default branch, and the workflow checks out the board's base branch, which can
  // differ. Tickets made anywhere else would land on a branch nobody reads the board from.
  const base = config.conductor.base_branch;
  const branch = currentBranch(context.place.root) ?? refBranch(run.ref);
  if (branch !== base) {
    return skip(
      `Nothing to do: routines are made on ${base}, the board's base branch, and this checkout is ${branch === undefined ? 'on no branch' : `on ${branch}`}.`,
    );
  }

  // Made again on each attempt: a refused push takes the commit back, tickets and all, and the
  // next attempt pulls first, so it sees any ticket someone else made meanwhile.
  let created: Made[] = [];
  const op = findOperation('routine.run') as AnyOperation;
  const { outcome } = await syncAndPush(context, run, say, async () => {
    created = (await context.call<{ created: Made[] }>(op, {})).value.created;
    if (created.length === 0) return undefined;
    const ids = created.map((routine) => routine.ticket ?? '');
    return {
      subject: `clara: routines, ${ids.length <= 3 ? ids.join(', ') : `${ids.length} tickets`}`,
      lines: created.map(
        (routine) => `${routine.ticket}: ${routine.name}, due ${routine.occurrence}`,
      ),
    };
  });

  setOutput(run, 'committed', outcome.committed ?? '');
  setOutput(run, 'created', created.map((routine) => routine.ticket).join(' '));
  const summary = ['### Clara routines', ''];
  if (created.length === 0) summary.push('Nothing was due: every routine has its ticket.');
  for (const routine of created) {
    summary.push(
      `- ${markdownCode(routine.ticket ?? '')} ${markdownText(routine.title)}, for ${markdownCode(routine.name)} (${routine.occurrence})`,
    );
  }
  if (outcome.committed !== null) {
    summary.push(
      '',
      `Committed the board as ${markdownCode(outcome.committed.slice(0, 7))} and pushed it to ${markdownCode(base)}.`,
    );
  }
  addSummary(run, summary.join('\n'));

  if (context.globals.json) {
    context.json({ ran: true, why: null, committed: outcome.committed, created });
    return 0;
  }
  const lines = created.map(
    (routine) => `${routine.ticket} ${routine.title}, for ${routine.name} (${routine.occurrence})`,
  );
  if (created.length === 0) lines.push('Nothing was due: every routine has its ticket.');
  if (outcome.committed !== null) {
    lines.push(`Committed the board as ${outcome.committed.slice(0, 7)} and pushed it to ${base}.`);
  }
  context.out(lines);
  return 0;
}
