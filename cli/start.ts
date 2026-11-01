/**
 * `clara start <id>`: one agent works one ticket, in a worktree of its own, until the ticket
 * waits for review, is blocked with a question, or the run ends another way (D8, D-103). The
 * dispatcher does the work (library/conductor/dispatch.ts); this command asks for trust in
 * the terminal first, prints the run as it goes, and stops it on Ctrl-C.
 */
import { builtInAdapters } from '../library/conductor/adapters/index.js';
import { type DispatchNotice, dispatch } from '../library/conductor/dispatch.js';
import type { RouteSource } from '../library/conductor/route.js';
import { claraHome, commandsToTrust } from '../library/conductor/trust.js';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import type { AttemptReason, RunRecord } from '../library/model/run.js';
import type { Config } from '../library/model/types.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { ensureTrusted } from './gates.js';
import { firstLine, indent, plural } from './print.js';
import type { Context } from './run.js';

/** Lines of a failing check's output shown under it. The run keeps the whole tail. */
const SHOWN_LINES = 12;

export const VIA: Record<RouteSource, string> = {
  given: 'as asked',
  assignee: 'its assignee',
  router: "the board's router chose it",
  rule: 'a routing rule chose it',
};

export const WHY: Record<AttemptReason, string> = {
  start: 'starting',
  checks: 'the checks failed, so it tries again',
  answer: 'with the answer to its question',
  changes: 'with the changes asked for in review',
};

function seconds(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** How long a run took, for a person: `42 s`, `3 min`, `1 h 5 min`. */
export function took(run: Pick<RunRecord, 'started' | 'ended'>): string {
  const ended = run.ended === null ? Date.now() : Date.parse(run.ended);
  const total = Math.max(0, Math.round((ended - Date.parse(run.started)) / 1000));
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function dollars(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function lastLines(text: string, count: number): string {
  const lines = text.split('\n');
  return lines.slice(Math.max(0, lines.length - count)).join('\n');
}

/** What a person sees of the run as it goes. Agent text is shown, never obeyed: `out` makes it safe. */
function noticeLines(context: Context, notice: DispatchNotice): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 6);
  switch (notice.type) {
    case 'run': {
      const { run } = notice;
      return [
        `${p.bold(run.ticket)} goes to ${p.bold(`agent:${run.agent}`)} ${p.dim(`(${VIA[notice.via]})`)}${run.model === null ? '' : ` with ${run.model}`}`,
        p.dim(`  branch ${run.branch}, in ${run.worktree}`),
        ...(notice.resumes ? [p.dim('  It carries on the session of its last run.')] : []),
      ];
    }
    case 'setup': {
      const { result } = notice;
      const mark = result.passed ? p.green('✓') : p.red('✗');
      return [
        `  ${mark} setup ${result.name}  ${p.dim(seconds(result.duration_ms))}`,
        ...(result.passed || result.tail === ''
          ? []
          : indent(p.dim(lastLines(result.tail, SHOWN_LINES)), '      ')),
      ];
    }
    case 'attempt':
      return [`Attempt ${notice.n}: ${WHY[notice.why]}`];
    case 'new_session':
      return [
        p.yellow(
          '  The agent no longer has the session, so it starts a new one with the whole ticket.',
        ),
      ];
    case 'agent': {
      const { event } = notice;
      if (event.type === 'tool') return [`  ${p.dim('·')} ${firstLine(event.summary, room)}`];
      if (event.type === 'permission_denied') {
        return [`  ${p.yellow('refused')} ${firstLine(event.summary, room - 8)}`];
      }
      if (event.type === 'error')
        return [`  ${p.red('error')} ${firstLine(event.message, room - 6)}`];
      return [];
    }
    case 'checks':
      return [`Checks on ${notice.commit.slice(0, 12)}`];
    case 'check': {
      const { result } = notice;
      const mark = result.passed ? p.green('✓') : p.red('✗');
      const exit =
        result.passed || result.exit_code === null ? '' : p.dim(`  exit ${result.exit_code}`);
      return [
        `  ${mark} ${result.name}  ${p.dim(seconds(result.duration_ms))}${exit}`,
        ...(result.passed || result.tail === ''
          ? []
          : indent(p.dim(lastLines(result.tail, SHOWN_LINES)), '      ')),
      ];
    }
    case 'finished':
      return [];
  }
}

/** How the run ended, and what to do next. */
function endLines(context: Context, run: RunRecord, stoppedHere: boolean): string[] {
  const p = context.printer.paint;
  const id = run.ticket;
  const spent = `${plural(run.attempts.length, 'attempt')}, ${took(run)}, ${dollars(run.usage.cost_usd)}`;
  const reason = run.reason ?? '';
  const output = p.dim(`The agent's output is in .clara/.local/runs/${run.id}.log.`);
  switch (run.outcome) {
    case 'review':
      return [
        p.green(`${id} is waiting for review, its checks passed. ${spent}.`),
        p.dim(
          `Read it with clara show ${id}, then clara approve ${id} or clara request-changes ${id} "<what to change>".`,
        ),
      ];
    case 'blocked':
      return [
        p.yellow(`${id} is blocked. ${spent}.`),
        ...indent(reason),
        p.dim(`Answer with clara answer ${id} "<answer>", then clara start ${id} carries on.`),
      ];
    case 'stopped':
      // Stopped here, the agent still holds the ticket and can carry on. Stopped because the
      // ticket moved or was given to someone else, it is no longer the agent's to carry on.
      return stoppedHere
        ? [
            `You stopped the run. ${spent}.`,
            p.dim(`clara start ${id} carries on where it stopped.`),
          ]
        : [p.yellow(`The run stopped. ${spent}.`), ...indent(reason)];
    default:
      return [
        p.red(`The run ended without handing ${id} in (${run.outcome ?? 'unknown'}). ${spent}.`),
        ...indent(reason),
        output,
      ];
  }
}

export async function runStart(context: Context, input: Record<string, unknown>): Promise<number> {
  const id = String(input.id);
  const by = await context.actor();
  if (isAgentActor(by)) {
    // The run's agent works as agent:<name> with its own limits; one agent starting another
    // would step around them, and around the person who chose to spend.
    throw fail(
      'PERSON_ONLY',
      'Only a person starts an agent on a ticket.',
      `Ask a person on this machine to run clara start ${id}.`,
      { actor: by },
    );
  }
  const self = context.io.self;
  if (self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agent.',
      'Run clara start from the clara command itself.',
    );
  }

  const config = (
    await context.call<{ config: Config }>(findOperation('config.get') as AnyOperation, {})
  ).value.config;
  const commands = commandsToTrust(config);
  if (commands.length > 0) await ensureTrusted(context, commands);

  const human = !context.globals.json && !context.globals.quiet;
  // Ctrl-C stops the run as a person stopping it: the agent is interrupted, given a moment
  // to finish, then ended, and the run is recorded as stopped.
  const stop = new AbortController();
  let ended = false;
  void context.io.until?.().then(() => {
    if (ended) return;
    if (human) context.out([context.printer.paint.yellow('Stopping the agent…')]);
    stop.abort();
  });

  const result = await dispatch({
    root: context.place.root,
    home: claraHome(context.io.env),
    session: context.session(),
    env: context.io.env,
    adapters: context.io.agents?.() ?? builtInAdapters(),
    mcp: (env) => {
      const command = self();
      return { command: command.command, args: [...command.args, 'mcp'], env };
    },
    by,
    ticket: id,
    ...(typeof input.agent === 'string' && { agent: input.agent }),
    ...(typeof input.model === 'string' && { model: input.model }),
    signal: stop.signal,
    onNotice(notice) {
      if (human) context.out(noticeLines(context, notice));
    },
  });

  ended = true;

  const { run } = result;
  if (context.globals.json) context.json({ run, ticket: result.ticket, via: result.via });
  else if (human) context.out(['', ...endLines(context, run, stop.signal.aborted)]);
  // A script waiting on the run learns whether the ticket reached review.
  return run.outcome === 'review' ? 0 : 1;
}
