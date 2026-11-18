/**
 * The Action's `work` mode (D8, D12, D-133): the Actions runtime. On a schedule, by hand or on
 * a push to the base branch, it runs `clara work --once` for the tickets of agents whose
 * profile says `runtime: actions`. Each ticket handed in has its branch pushed and a pull
 * request opened whose title says `(closes APP-12)`, so merging it marks the ticket done by
 * the merge rules; then the board's changes are committed and pushed.
 *
 * What it trusts, and what it keeps from the agents:
 *
 * - It trusts the board's commands without asking, as no person is there to ask. The workflow
 *   runs only what the base branch holds, which only those who may push to it can change, and
 *   it never runs for a pull request, so no one else's commands run.
 * - The GitHub token never reaches an agent. The checkout must not keep it in git's
 *   configuration, and it is taken out of the environment the agents and the checks start
 *   with (CREDENTIAL_VARIABLES). Clara gives it to git and gh only for its own push and pull
 *   request, in that call's environment alone.
 * - The agent's own key comes from a repository secret the workflow passes on. Without it the
 *   agent is unavailable, its tickets are skipped with a notice, and the run is green.
 */

import { EXPERIMENTAL } from '../../library/conductor/adapter.js';
import { builtInAdapters } from '../../library/conductor/adapters/index.js';
import { openTicketPullRequest } from '../../library/conductor/land.js';
import { redact } from '../../library/conductor/redact.js';
import { runStore } from '../../library/conductor/runs.js';
import { trustStore } from '../../library/conductor/trust.js';
import { planWork, work } from '../../library/conductor/work.js';
import { fail, isClaraError } from '../../library/errors.js';
import { runGit } from '../../library/git/exec.js';
import { boardName } from '../../library/model/ids.js';
import { ENDED } from '../../library/model/outcomes.js';
import type { RunRecord } from '../../library/model/run.js';
import { claraHome } from '../../library/node/home.js';
import { ticketReview } from '../../library/ops/context.js';
import { execute } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { boardCommands } from '../gates.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { noticeLines } from '../work.js';
import {
  type ActionsRun,
  addSummary,
  annotation,
  CREDENTIAL_VARIABLES,
  gitCredentials,
  refBranch,
  setOutput,
} from './actions.js';
import { markdownCode, markdownText } from './markdown.js';
import { syncAndPush } from './sync.js';

/**
 * The events work runs for. Never `pull_request` or `pull_request_target`: a pull request's
 * board is someone else's until it is merged, and agents run only what the base branch holds.
 */
const EVENTS = new Set(['schedule', 'workflow_dispatch', 'push']);

/** The environment without anything that hands out a credential. */
export function withoutCredentials(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const kept = { ...env };
  for (const name of CREDENTIAL_VARIABLES) delete kept[name];
  return kept;
}

/** Whether the checkout keeps a token in git's configuration, as actions/checkout does by default. */
function keptCredentials(root: string): boolean {
  const ran = runGit(root, ['config', '--includes', '--get-regexp', '^http\\..*\\.extraheader$']);
  return ran.ok && ran.stdout.trim() !== '';
}

interface Opened {
  id: string;
  url: string;
  existed: boolean;
}

interface NotOpened {
  id: string;
  message: string;
}

function maxOf(input: Record<string, unknown>): number | undefined {
  if (input.max === undefined) return undefined;
  const max = Number(input.max);
  if (!Number.isInteger(max) || max < 1 || max > 32) {
    throw fail('INVALID_INPUT', '--max must be a whole number from 1 to 32.', 'Write --max 3.');
  }
  return max;
}

export async function workMode(
  context: Context,
  run: ActionsRun,
  input: Record<string, unknown>,
): Promise<number> {
  const root = context.place.root;
  const json = context.globals.json;
  const max = maxOf(input);
  const say = (lines: string[]) => {
    if (!json && lines.length > 0) context.out(lines);
  };
  const skip = (why: string, shown: string = why): number => {
    for (const name of ['handed_in', 'opened', 'committed']) setOutput(run, name, '');
    addSummary(run, ['### Clara work', '', markdownText(why)].join('\n'));
    if (json) {
      context.json({
        worked: false,
        why,
        runs: [],
        skipped: [],
        pull_requests: [],
        not_opened: [],
        committed: null,
      });
    } else {
      context.out([shown]);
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
  if (run.token === undefined) {
    const why =
      'Nothing was worked: the run has no token to push the work and open its pull requests with.';
    return skip(why, annotation('notice', `${why} Pass one in the action's \`token\` input.`));
  }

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

  // Each ticket handed in gets its pull request, unless a reviewer sent it back or it has one.
  const worked = result.runs.filter((each) => each.purpose !== 'review');
  const handedIn = [
    ...new Set(worked.filter((each) => each.outcome === 'review').map((each) => each.ticket)),
  ];
  const opened: Opened[] = [];
  const notOpened: NotOpened[] = [];
  const ghEnv: Record<string, string | undefined> = {
    ...env,
    GH_TOKEN: run.token,
    GH_HOST: new URL(run.server).host,
  };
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
    try {
      const pr = await openTicketPullRequest({
        root,
        session,
        env: ghEnv,
        by,
        ...(context.io.gh !== undefined && { gh: context.io.gh() }),
        id,
        branch,
        commit,
        base,
        again: 'The next run opens it, or open it by hand from the branch.',
        pushEnv: gitCredentials(run),
        closes: true,
      });
      opened.push({ id, ...pr });
      say([`${id}: ${pr.existed ? 'its pull request was open already' : 'opened'} ${pr.url}`]);
    } catch (error) {
      if (!isClaraError(error)) throw error;
      const message = redact(error.message, ghEnv);
      notOpened.push({ id, message });
      say([annotation('error', `${id}'s pull request was not opened: ${message}`)]);
    }
  }

  const { outcome } = await syncAndPush(context, run, (line) => say([line]), 'keep');

  setOutput(run, 'handed_in', handedIn.join(' '));
  setOutput(run, 'opened', opened.map((each) => each.url).join(' '));
  setOutput(run, 'committed', outcome.committed ?? '');
  addSummary(run, summary(worked, result.skipped, opened, notOpened, outcome.committed, base));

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
      pull_requests: opened,
      not_opened: notOpened,
      committed: outcome.committed,
    });
  } else {
    const lines = [
      `${plural(worked.length, 'run')}, ${plural(handedIn.length, 'ticket')} handed in, ${plural(opened.length, 'pull request')} opened.`,
    ];
    if (outcome.committed !== null) {
      lines.push(
        `Committed the board as ${outcome.committed.slice(0, 7)} and pushed it to ${base}.`,
      );
    }
    context.out(lines);
  }
  // A run that failed is the board's to show; a pull request that could not be opened is work
  // handed in and stranded, which someone has to see.
  return notOpened.length === 0 ? 0 : 1;
}

function summary(
  runs: RunRecord[],
  skipped: { ticket: string; code: string; message: string }[],
  opened: Opened[],
  notOpened: NotOpened[],
  committed: string | null,
  base: string,
): string {
  const lines = ['### Clara work', ''];
  if (runs.length === 0) lines.push('No agent was started.');
  for (const each of runs) {
    const pr = opened.find((entry) => entry.id === each.ticket);
    const outcome = ENDED[each.outcome ?? 'crashed'];
    const said = pr === undefined ? '' : `: ${pr.url}`;
    const why =
      each.outcome === 'review' || each.reason === null ? '' : `: ${markdownText(each.reason)}`;
    lines.push(
      `- ${markdownCode(each.ticket)} ${markdownText(outcome)} by ${markdownCode(`agent:${each.agent}`)}${said}${why}`,
    );
  }
  for (const each of notOpened) {
    lines.push(
      `- ${markdownCode(each.id)}'s pull request was not opened: ${markdownText(each.message)}`,
    );
  }
  for (const each of skipped) {
    if (each.code === 'OTHER_RUNTIME') continue;
    lines.push(`- ${markdownCode(each.ticket)} was not worked: ${markdownText(each.message)}`);
  }
  if (committed !== null) {
    lines.push(
      '',
      `Committed the board as ${markdownCode(committed.slice(0, 7))} and pushed it to ${markdownCode(base)}.`,
    );
  }
  return lines.join('\n');
}
