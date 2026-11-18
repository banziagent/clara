/**
 * The Action's `work` mode (D8, D12, D-133, D-137): the Actions runtime, in two jobs.
 *
 * The first, `work --out <folder>`, runs `clara work --once` for the tickets of agents whose
 * profile says `runtime: actions`, on a schedule, by hand or on a push to the base branch. It
 * holds no token that can write: an agent shares its machine, and a process there can read
 * every other one's environment. It commits the board's changes on the commit it began from and
 * leaves that commit and each handed-in ticket's branch in the folder (`handoff.ts`), which the
 * workflow passes to the second job.
 *
 * The second, `work --land <folder>` (`land.ts`), runs no agent. It checks what the first left
 * as a stranger's, pushes each branch, opens a pull request whose title says `(closes APP-12)`,
 * so merging it marks the ticket done, and pushes the board.
 *
 * What the first trusts, and what it keeps from the agents:
 *
 * - It trusts the board's commands without asking, as no person is there to ask. The workflow
 *   runs only what the base branch holds, which only those who may push to it can change, and
 *   it never runs for a pull request, so no one else's commands run.
 * - It refuses a token, and a checkout that kept one in git's configuration. The variables that
 *   hand out the runner's own credentials are taken out of the agents' environment.
 * - The agent's own key comes from a repository secret the workflow passes on. Without it the
 *   agent is unavailable, its tickets are skipped with a notice, and the run is green.
 */

import { resolve } from 'node:path';
import { EXPERIMENTAL } from '../../library/conductor/adapter.js';
import { builtInAdapters } from '../../library/conductor/adapters/index.js';
import { runStore } from '../../library/conductor/runs.js';
import { trustStore } from '../../library/conductor/trust.js';
import { planWork, work } from '../../library/conductor/work.js';
import { fail } from '../../library/errors.js';
import { runGit } from '../../library/git/exec.js';
import { boardName } from '../../library/model/ids.js';
import { ENDED } from '../../library/model/outcomes.js';
import type { RunRecord } from '../../library/model/run.js';
import { claraHome } from '../../library/node/home.js';
import { ticketReview } from '../../library/ops/context.js';
import { execute } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { boardCommands } from '../gates.js';
import { followed, within } from '../inside.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { runSync } from '../sync.js';
import { noticeLines } from '../work.js';
import {
  type ActionsRun,
  addSummary,
  annotation,
  botIdentity,
  CREDENTIAL_VARIABLES,
  refBranch,
  setOutput,
} from './actions.js';
import { type Handoff, writeHandoff } from './handoff.js';
import { markdownCode, markdownText } from './markdown.js';

/**
 * The events work runs for. Never `pull_request` or `pull_request_target`: a pull request's
 * board is someone else's until it is merged, and agents run only what the base branch holds.
 */
export const EVENTS = new Set(['schedule', 'workflow_dispatch', 'push']);

/** The environment without anything that hands out a credential. */
export function withoutCredentials(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const kept = { ...env };
  for (const name of CREDENTIAL_VARIABLES) delete kept[name];
  return kept;
}

/** Whether the checkout keeps a token in git's configuration, as actions/checkout does by default. */
export function keptCredentials(root: string): boolean {
  const ran = runGit(root, ['config', '--includes', '--get-regexp', '^http\\..*\\.extraheader$']);
  return ran.ok && ran.stdout.trim() !== '';
}

function maxOf(input: Record<string, unknown>): number | undefined {
  if (input.max === undefined) return undefined;
  const max = Number(input.max);
  if (!Number.isInteger(max) || max < 1 || max > 32) {
    throw fail('INVALID_INPUT', '--max must be a whole number from 1 to 32.', 'Write --max 3.');
  }
  return max;
}

/**
 * The folder the work is left in for the land job. It is outside the repository, where no agent
 * works and no commit can take it, such as `$RUNNER_TEMP/clara-work`.
 */
async function outFolder(context: Context, input: Record<string, unknown>): Promise<string> {
  if (typeof input.out !== 'string' || input.out === '') {
    throw fail(
      'INVALID_INPUT',
      'work needs --out, the folder to leave the work in for the land job.',
      'Write --out "$RUNNER_TEMP/clara-work", as the workflow `clara github setup` writes does.',
    );
  }
  const out = resolve(context.io.cwd, input.out);
  const root = context.place.root;
  // Inside as written, or once its links are followed.
  if (within(out, root) || within(await followed(out), await followed(root))) {
    throw fail(
      'INVALID_PATH',
      `${input.out} is inside the repository, where the agents work.`,
      'Write --out "$RUNNER_TEMP/clara-work".',
    );
  }
  return out;
}

export async function workMode(
  context: Context,
  run: ActionsRun,
  input: Record<string, unknown>,
): Promise<number> {
  if (input.land !== undefined) return (await import('./land.js')).landMode(context, run, input);
  const root = context.place.root;
  const json = context.globals.json;
  const max = maxOf(input);
  const out = await outFolder(context, input);
  const say = (lines: string[]) => {
    if (!json && lines.length > 0) context.out(lines);
  };
  const skip = (why: string): number => {
    setOutput(run, 'handed_in', '');
    setOutput(run, 'land', 'false');
    addSummary(run, ['### Clara work', '', markdownText(why)].join('\n'));
    if (json) {
      context.json({
        worked: false,
        why,
        runs: [],
        skipped: [],
        handed_in: [],
        board: null,
        out: null,
      });
    } else {
      context.out([why]);
    }
    return 0;
  };

  if (!EVENTS.has(run.event)) {
    return skip(
      `Nothing to do: work runs on a schedule, by hand or on a push to the base branch, and this run is for ${run.event}. Agents run only what the base branch holds.`,
    );
  }
  const session = context.session();
  const board = await loadBoard(session.storage);
  const base = board.config.conductor.base_branch;
  if (refBranch(run.ref) !== base) {
    return skip(
      `Nothing to do: work runs on ${base}, the board's base branch, and this run is for ${run.ref ?? 'no branch'}.`,
    );
  }
  if (keptCredentials(root)) {
    throw fail(
      'INVALID_INPUT',
      "The checkout kept the workflow's token in git's configuration, where every agent could read it.",
      'Check out with `persist-credentials: false`, as the workflow `clara github setup` writes does. Clara gives git the token for its own pushes only.',
    );
  }
  if (run.tokens.length > 0) {
    throw fail(
      'INVALID_INPUT',
      `The job that runs the agents was given a token in ${run.tokens.join(' and ')}, which any agent could read.`,
      'Give GITHUB_TOKEN to the land job alone, as the workflow `clara github setup` writes does, and give this job `contents: read`.',
    );
  }
  const start = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();

  const adapters = context.io.agents?.() ?? builtInAdapters();
  const clock = session.env.clock;
  const earlier = session.local === undefined ? [] : (await runStore(session.local).list()).runs;
  const plan = await planWork(board, earlier, {
    now: clock.now(),
    adapters: adapters.map((adapter) => adapter.id),
    runtime: 'actions',
  });
  if (plan.waves.length === 0) {
    return skip('Nothing to work: no ticket is ready for an agent that runs in GitHub Actions.');
  }

  const self = context.io.self;
  if (self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agents.',
      "Run the Action with Clara's own command line.",
    );
  }
  const home = claraHome(context.io.env);
  // The base branch holds these, and only those who may push to it changed them.
  const { commands, files } = await boardCommands(context);
  if (commands.length > 0 || files.length > 0) {
    trustStore(home).grant(root, [...commands, ...files], clock.now());
    say([
      `Trusting what ${base} holds: ${plural(commands.length, 'command')} of the board, and ${plural(files.length, 'file')} an agent loads by itself.`,
    ]);
  }

  // A run is the person's who started it, or whose edit of the schedule started it.
  const by =
    (run.actor === undefined ? undefined : boardName(run.actor)) ?? (await context.actor());
  const env = withoutCredentials(context.io.env);
  const labelled = new Set<string>();
  const stop = new AbortController();
  let ended = false;
  void context.io.until?.().then(() => {
    if (!ended) stop.abort();
  });
  const result = await work({
    root,
    home,
    session,
    env,
    adapters,
    mcp: (agentEnv) => {
      const command = self();
      return { command: command.command, args: [...command.args, 'mcp'], env: agentEnv };
    },
    by,
    signal: stop.signal,
    once: true,
    runtime: 'actions',
    ...(max !== undefined && { maxParallel: max }),
    onNotice(notice) {
      if (notice.type === 'skipped' && notice.code !== 'OTHER_RUNTIME') {
        // Usually an agent with no key: the workflow passes it from a secret that is not set.
        say([
          annotation('notice', `${notice.ticket} was not worked: ${notice.message} ${notice.hint}`),
        ]);
        return;
      }
      say(noticeLines(context, notice));
      if (notice.type === 'run' && notice.notice.type === 'run') {
        const { title, experimental } = notice.notice.adapter;
        if (experimental && !labelled.has(title)) {
          labelled.add(title);
          say([`  ${title}'s adapter is ${EXPERIMENTAL}.`]);
        }
      }
    },
  });
  ended = true;

  // Each ticket handed in goes to the land job, unless a reviewer sent it back or it has its
  // pull request already.
  const worked = result.runs.filter((each) => each.purpose !== 'review');
  const handedIn = [
    ...new Set(worked.filter((each) => each.outcome === 'review').map((each) => each.ticket)),
  ];
  const tickets: Handoff['tickets'] = [];
  for (const id of handedIn) {
    const review = (await execute(ticketReview, session, by, { id })).value;
    const { ticket } = review;
    const commit = review.handed_in?.commit;
    const branch = review.handed_in?.branch ?? ticket.branch;
    if (ticket.pr !== undefined) {
      say([`${id} has its pull request already: ${ticket.pr}`]);
      continue;
    }
    if (!(ticket.status === 'in_review' || ticket.status === 'done')) continue;
    if (commit === undefined || branch === undefined) continue;
    tickets.push({ id, branch, commit });
  }

  // The board's changes are committed here, on the commit the work began from, and pushed by
  // the land job, which holds the token this one never has.
  const { committed } = await runSync(context, { pull: false, push: false }, botIdentity());
  const land = committed !== null || tickets.length > 0;
  if (land) await writeHandoff(root, out, { format: 1, base: start, board: committed, tickets });

  setOutput(run, 'handed_in', tickets.map((each) => each.id).join(' '));
  setOutput(run, 'land', String(land));
  addSummary(run, summary(worked, result.skipped, tickets, committed));

  if (json) {
    context.json({
      worked: true,
      why: null,
      runs: result.runs.map((each) => ({
        id: each.id,
        ticket: each.ticket,
        agent: `agent:${each.agent}`,
        purpose: each.purpose,
        outcome: each.outcome,
        reason: each.reason,
        cost_usd: each.usage.cost_usd,
      })),
      skipped: result.skipped,
      handed_in: tickets,
      board: committed,
      out: land ? out : null,
    });
  } else {
    const lines = [
      `${plural(worked.length, 'run')}, ${plural(tickets.length, 'ticket')} handed in.`,
    ];
    if (land) {
      const what = [
        ...(committed === null ? [] : [`the board as ${committed.slice(0, 7)}`]),
        ...(tickets.length === 0 ? [] : [plural(tickets.length, 'branch', 'branches')]),
      ];
      lines.push(`Left ${what.join(' and ')} in ${out}, for the land job to push.`);
    } else {
      lines.push('Nothing to land: no ticket was handed in, and the board is as it was.');
    }
    context.out(lines);
  }
  return 0;
}

function summary(
  runs: RunRecord[],
  skipped: { ticket: string; code: string; message: string }[],
  tickets: Handoff['tickets'],
  committed: string | null,
): string {
  const lines = ['### Clara work', ''];
  if (runs.length === 0) lines.push('No agent was started.');
  for (const each of runs) {
    const outcome = ENDED[each.outcome ?? 'crashed'];
    const why =
      each.outcome === 'review' || each.reason === null ? '' : `: ${markdownText(each.reason)}`;
    lines.push(
      `- ${markdownCode(each.ticket)} ${markdownText(outcome)} by ${markdownCode(`agent:${each.agent}`)}${why}`,
    );
  }
  for (const each of skipped) {
    if (each.code === 'OTHER_RUNTIME') continue;
    lines.push(`- ${markdownCode(each.ticket)} was not worked: ${markdownText(each.message)}`);
  }
  if (committed !== null || tickets.length > 0) {
    lines.push(
      '',
      `The land job pushes ${tickets.length === 0 ? 'the board' : `the board and ${plural(tickets.length, 'branch', 'branches')}`}, and opens the pull requests.`,
    );
  }
  return lines.join('\n');
}
