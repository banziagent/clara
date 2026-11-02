/**
 * Review from the terminal (D9, D-105). `clara review <id>` shows what a ticket handed in:
 * the summary, the commit and branch, the checks recorded on that commit, the criteria, what
 * the branch changes, and what reviewers said since. `clara approve` lands the approved work
 * as the board's `conductor.on_approve` says, and `clara reject` discards the run's branch
 * after a yes.
 *
 * Landing is a person's act: an agent's approval is recorded and lands nothing. Everything
 * that would stop the landing is checked before the approval is recorded, so a refusal leaves
 * the ticket as it was.
 */
import { reconcile } from '../library/conductor/dispatch.js';
import {
  closeTicketWorktree,
  type Landed,
  type LandOptions,
  land,
  planLanding,
} from '../library/conductor/land.js';
import { runStore } from '../library/conductor/runs.js';
import { claraHome } from '../library/conductor/trust.js';
import { isRunBranch, worktreeFolder } from '../library/conductor/worktree.js';
import { fail } from '../library/errors.js';
import { diffStat } from '../library/git/branch.js';
import { baseCommit, branchExists, worktreeAt } from '../library/git/worktree.js';
import { isAgentActor } from '../library/model/ids.js';
import type { Config, Ticket } from '../library/model/types.js';
import type { TicketReview } from '../library/ops/context.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { type CommandSpec, findCommand } from './commands.js';
import { readable } from './output.js';
import { checkLines, colourStatus, heading, indent, plural, when } from './print.js';
import type { Context } from './run.js';

/** Lines of a failing check's output shown under it in a review. */
const SHOWN_LINES = 12;
/** Lines of the description a review shows; `clara show` has the rest. */
const DESCRIPTION_LINES = 12;
/** Files of the branch's changes a review lists. */
const SHOWN_FILES = 20;

const yes = (answer: string | undefined) => /^\s*y(es)?\s*$/i.test(answer ?? '');

function specOf(name: string): CommandSpec {
  return findCommand(name) as CommandSpec;
}

function op(name: string): AnyOperation {
  return findOperation(name) as AnyOperation;
}

async function reviewOf(context: Context, id: string): Promise<TicketReview> {
  return (await context.call<TicketReview>(op('ticket.review'), { id })).value;
}

async function configOf(context: Context): Promise<Config> {
  return (await context.call<{ config: Config }>(op('config.get'), {})).value.config;
}

interface Change {
  path: string;
  added: number;
  removed: number;
}

/** What the ticket's branch changes since it left the base branch, when git can tell. */
function changesOf(
  context: Context,
  config: Config,
  branch: string | undefined,
): { base: string; branch: string; files: Change[] } | undefined {
  if (branch === undefined) return undefined;
  const root = context.place.root;
  try {
    if (!branchExists(root, branch)) return undefined;
    const base = config.conductor.base_branch;
    const from = baseCommit(root, base);
    if (from === undefined) return undefined;
    const files = diffStat(root, from, branch);
    return files === undefined ? undefined : { base, branch, files };
  } catch {
    // Not a git repository, or git is not there: a review without the diff is still a review.
    return undefined;
  }
}

/** Refuses when a run on this machine is working the ticket: its worktree is in use. */
async function refuseActiveRun(context: Context, id: string): Promise<void> {
  const session = context.session();
  if (session.local === undefined) return;
  // Runs a crash left behind end here first, so only a run still going is in the way.
  await reconcile(session, { env: context.io.env });
  const { runs } = await runStore(session.local, { env: context.io.env }).list();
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

// -----------------------------------------------------------------------------------------
// clara review
// -----------------------------------------------------------------------------------------

export async function runReview(context: Context, input: Record<string, unknown>): Promise<number> {
  const review = await reviewOf(context, String(input.id));
  const config = await configOf(context);
  const branch = review.handed_in?.branch ?? review.ticket.branch;
  const changes = changesOf(context, config, branch);
  if (context.globals.json) {
    context.json({ ...review, ...(changes !== undefined && { changes }) });
    return 0;
  }
  context.out(reviewLines(context, review, config, changes));
  return 0;
}

function reviewLines(
  context: Context,
  review: TicketReview,
  config: Config,
  changes: ReturnType<typeof changesOf>,
): string[] {
  const p = context.printer.paint;
  const { ticket, handed_in: handedIn, checks } = review;
  const id = ticket.id;
  const lines = [
    `${p.bold(id)}  ${p.bold(ticket.title)}`,
    [
      ticket.type,
      colourStatus(p, ticket.status),
      ...(ticket.assignee ? [ticket.assignee] : []),
    ].join(p.dim(' · ')),
  ];

  lines.push('');
  if (handedIn === undefined) {
    lines.push(p.dim('Nothing handed in yet. Work goes to review with clara complete.'));
  } else {
    lines.push(`${heading(p, 'Handed in')} ${p.dim(`by ${handedIn.actor}, ${when(handedIn.ts)}`)}`);
    lines.push(...indent(handedIn.summary.trim()));
    const where = [
      ...(handedIn.commit === undefined ? [] : [`commit ${handedIn.commit.slice(0, 12)}`]),
      ...(handedIn.branch === undefined ? [] : [`branch ${handedIn.branch}`]),
      ...(handedIn.pr === undefined ? [] : [`pull request ${handedIn.pr}`]),
    ];
    if (where.length > 0) lines.push(p.dim(`  ${where.join(' · ')}`));
  }

  if (checks !== undefined) {
    const verdict = checks.passed
      ? p.green('passed')
      : checks.missing.length > 0 && checks.results.every((result) => result.passed)
        ? p.yellow(`not all run: ${checks.missing.join(', ')} did not`)
        : p.red('failed');
    lines.push(
      '',
      `${heading(p, 'Checks')} on ${checks.commit.slice(0, 12)}: ${verdict} ${p.dim(`(${checks.actor}, ${when(checks.ts)})`)}`,
    );
    const width = Math.max(...checks.results.map((result) => result.name.length));
    for (const result of checks.results) {
      lines.push(...checkLines(p, result, { shown: SHOWN_LINES, width }));
    }
  } else if (handedIn?.commit !== undefined && config.checks.length > 0) {
    lines.push('', `${heading(p, 'Checks')} ${p.yellow('never ran on the commit handed in')}`);
  }

  if (review.criteria.length > 0) {
    const met = review.criteria.filter((criterion) => criterion.done).length;
    lines.push(
      '',
      `${heading(p, 'Acceptance criteria')} ${p.dim(`${met} of ${review.criteria.length} met`)}`,
    );
    for (const criterion of review.criteria) {
      lines.push(`  ${criterion.done ? p.green('[x]') : p.dim('[ ]')} ${criterion.text}`);
    }
  }

  const description = review.description.trim();
  if (description !== '') {
    const all = description.split('\n');
    lines.push(
      '',
      heading(p, 'Description'),
      ...indent(all.slice(0, DESCRIPTION_LINES).join('\n')),
    );
    if (all.length > DESCRIPTION_LINES) lines.push(p.dim(`  … the rest: clara show ${id}`));
  }

  if (changes !== undefined) {
    const added = changes.files.reduce((sum, file) => sum + file.added, 0);
    const removed = changes.files.reduce((sum, file) => sum + file.removed, 0);
    lines.push(
      '',
      `${heading(p, 'Changes')} ${p.dim(`${changes.branch} against ${changes.base}:`)} ${plural(changes.files.length, 'file')}, ${p.green(`+${added}`)} ${p.red(`−${removed}`)}`,
    );
    const shown = changes.files.slice(0, SHOWN_FILES);
    const width = Math.max(0, ...shown.map((file) => file.path.length));
    for (const file of shown) {
      lines.push(
        `  ${file.path.padEnd(width)}  ${p.green(`+${file.added}`)} ${p.red(`−${file.removed}`)}`,
      );
    }
    if (changes.files.length > SHOWN_FILES) {
      lines.push(p.dim(`  and ${plural(changes.files.length - SHOWN_FILES, 'more file')}`));
    }
    lines.push(p.dim(`  The diff: git diff ${changes.base}...${changes.branch}`));
  }

  if (review.reviews.length > 0) {
    lines.push('', heading(p, 'Since then'));
    const said = {
      approved: 'approved it',
      changes_requested: 'asked for changes',
      rejected: 'rejected it',
      commented: 'commented',
    };
    for (const entry of review.reviews) {
      lines.push(`  ${entry.actor} ${said[entry.verdict]} ${p.dim(when(entry.ts))}`);
      if (entry.note !== undefined && entry.note.trim() !== '') {
        lines.push(...indent(entry.note.trim(), '    '));
      }
    }
  }

  if (ticket.status === 'in_review') {
    const lands = {
      pr: 'opens a pull request',
      merge: `merges it into ${config.conductor.base_branch}`,
      none: 'lands nothing',
    }[config.conductor.on_approve];
    lines.push(
      '',
      heading(p, 'Next'),
      `  clara approve ${id}  ${p.dim(`moves it to done, and ${lands}`)}`,
      `  clara request-changes ${id} "<what to change>"`,
      `  clara reject ${id} "<why>"`,
    );
  }
  return lines;
}

// -----------------------------------------------------------------------------------------
// clara approve
// -----------------------------------------------------------------------------------------

function landOptions(context: Context, by: string, id: string): LandOptions {
  return {
    root: context.place.root,
    home: claraHome(context.io.env),
    session: context.session(),
    env: context.io.env,
    by,
    ticket: id,
    ...(context.io.gh !== undefined && { gh: context.io.gh() }),
  };
}

export async function runApprove(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  const by = await context.actor();
  const spec = specOf('approve');
  const approval = { id: input.id, ...(input.note !== undefined && { note: input.note }) };
  // An agent's approval is recorded; landing it is a person's to do.
  if (isAgentActor(by)) return approveOnly(context, spec, approval);

  const review = await reviewOf(context, String(input.id));
  const id = review.ticket.id;
  const options = landOptions(context, by, id);

  if (review.ticket.status === 'done') {
    // Approved already: approving again lands what is still to land, as after a failure.
    const plan = await planLanding(options);
    if (plan.how === 'none') {
      throw fail(
        'APPROVE_STATUS',
        `${id} is approved already, and has nothing left to land: ${plan.why}`,
        `See what it handed in with \`clara review ${id}\`.`,
        { ticket: id, status: 'done' },
      );
    }
    await refuseActiveRun(context, id);
    const landed = await land(options, plan);
    if (context.globals.json) context.json({ ticket: review.ticket, landed });
    else if (!context.globals.quiet) context.out(landedLines(context, landed));
    return 0;
  }

  if (review.ticket.status !== 'in_review') return approveOnly(context, spec, approval);

  // Everything that would stop the landing is found before the approval is recorded.
  const plan = await planLanding(options);
  if (plan.how !== 'none') await refuseActiveRun(context, id);
  const result = await context.call<{ ticket: Ticket }>(op('ticket.approve'), approval);
  let landed: Landed | undefined;
  let failure: unknown;
  try {
    landed = await land(options, plan);
  } catch (error) {
    failure = error;
  }
  if (context.globals.json) {
    if (failure === undefined) context.json({ ...result.value, landed });
  } else if (!context.globals.quiet || failure !== undefined) {
    context.out([
      ...readable(context, spec, input, result.value, result.changed),
      ...(landed === undefined ? [] : landedLines(context, landed)),
    ]);
  }
  // The approval stands; the error says that approving again lands it.
  if (failure !== undefined) throw failure;
  return 0;
}

async function approveOnly(
  context: Context,
  spec: CommandSpec,
  approval: Record<string, unknown>,
): Promise<number> {
  const result = await context.call<{ ticket: Ticket }>(op('ticket.approve'), approval);
  if (context.globals.json) context.json(result.value);
  else context.out(readable(context, spec, approval, result.value, result.changed));
  return 0;
}

function landedLines(context: Context, landed: Landed): string[] {
  const p = context.printer.paint;
  const left = (text: string | undefined) =>
    text === undefined ? [] : [p.yellow(`Clara could not tidy up after: ${text}`)];
  switch (landed.how) {
    case 'pr':
      return [
        landed.existed
          ? `A pull request for ${landed.branch} was open already: ${landed.url}`
          : `Opened a pull request for ${landed.branch}: ${landed.url}`,
        ...left(landed.left),
      ];
    case 'merge':
      return [
        `Merged ${landed.branch} into ${landed.base} as ${landed.commit.slice(0, 12)}${landed.deleted ? ', and deleted the branch' : ''}.`,
        ...left(landed.left),
      ];
    default:
      // Said only when someone might have looked for a pull request or a merge.
      return landed.expected ? [p.dim(`Nothing landed: ${landed.why}`)] : [];
  }
}

// -----------------------------------------------------------------------------------------
// clara reject
// -----------------------------------------------------------------------------------------

export async function runReject(context: Context, input: Record<string, unknown>): Promise<number> {
  const spec = specOf('reject');
  const review = await reviewOf(context, String(input.id));
  const id = review.ticket.id;
  const root = context.place.root;
  const home = claraHome(context.io.env);
  const branch = review.handed_in?.branch ?? review.ticket.branch;
  const keep = input.keep === true;

  // What rejecting would discard: the run's worktree, and the branch Clara made for it.
  let tree: string | undefined;
  let runBranch: string | undefined;
  if (!keep && review.ticket.status === 'in_review') {
    try {
      const path = worktreeFolder(home, root, id);
      if (worktreeAt(root, path) !== undefined) tree = path;
      if (branch !== undefined && isRunBranch(branch, id) && branchExists(root, branch)) {
        runBranch = branch;
      }
    } catch {
      // Not a git repository: there is nothing of git's to discard.
    }
  }
  const discards = tree !== undefined || runBranch !== undefined;
  if (discards) {
    await refuseActiveRun(context, id);
    if (input.yes !== true) await confirmDiscard(context, id, tree, runBranch);
  }

  const result = await context.call<{ ticket: Ticket }>(op('ticket.reject'), {
    id,
    note: input.note,
  });
  let deleted = false;
  if (discards) {
    deleted = closeTicketWorktree(
      { root, home },
      id,
      runBranch ?? branch ?? '',
      runBranch !== undefined,
    );
  }
  if (context.globals.json) {
    context.json({
      ...result.value,
      discarded: { worktree: tree ?? null, branch: deleted ? (runBranch ?? null) : null },
    });
    return 0;
  }
  const p = context.printer.paint;
  const lines = readable(context, spec, input, result.value, result.changed);
  if (tree !== undefined || deleted) {
    const gone = [
      ...(tree === undefined ? [] : ['its worktree']),
      ...(deleted ? [`the branch ${runBranch}`] : []),
    ];
    lines.push(p.dim(`Discarded ${gone.join(' and ')}.`));
  } else if (keep && branch !== undefined) {
    lines.push(p.dim(`Kept the branch ${branch}.`));
  }
  context.out(lines);
  return 0;
}

async function confirmDiscard(
  context: Context,
  id: string,
  tree: string | undefined,
  branch: string | undefined,
): Promise<void> {
  const what = [
    ...(branch === undefined ? [] : [`the branch ${branch}, with its commits`]),
    ...(tree === undefined ? [] : [`the worktree ${tree}`]),
  ].join(' and ');
  const ask = context.io.ask;
  const agent = isAgentActor(await context.actor());
  if (ask !== undefined && context.io.isTTY && !context.globals.json && !agent) {
    const answer = await ask(`Rejecting ${id} deletes ${what}. Go ahead? [y/N] `);
    if (yes(answer)) return;
    throw fail('CONFIRM_NEEDED', `${id} was not rejected.`, 'Nothing changed.', { ticket: id });
  }
  throw fail(
    'CONFIRM_NEEDED',
    `Rejecting ${id} deletes ${what}, so it needs a yes.`,
    `Run \`clara reject ${id} "<why>" --yes\` to go ahead, or add --keep to keep them.`,
    { ticket: id },
  );
}
