/**
 * `clara work`: the work loop (D8, D-104). Agents work every ticket that is ready for them, as
 * many at once as the limits allow, and start what each run unblocks as it ends. The loop is
 * library/conductor/work.ts; this command asks for trust in the terminal first, prints one line
 * per thing that happens, since several runs share the terminal, and stops every run on Ctrl-C.
 * With --dry-run it prints the plan instead: waves of tickets that can run together.
 */

import { EXPERIMENTAL } from '../library/conductor/adapter.js';
import { builtInAdapters } from '../library/conductor/adapters/index.js';
import { runStore } from '../library/conductor/runs.js';
import { planWork, type WorkNotice, type WorkPlan, work } from '../library/conductor/work.js';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import { ENDED, outcomeTone } from '../library/model/outcomes.js';
import type { RunOutcome, RunRecord } from '../library/model/run.js';
import type { Runtime } from '../library/model/types.js';
import { claraHome } from '../library/node/home.js';
import { loadBoard } from '../library/ops/load.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { answeredLine, askLines } from './asks.js';
import { boardCommands, ensureTrusted, everything } from './gates.js';
import { dollars, firstLine, plural, table, took } from './print.js';
import type { Context } from './run.js';
import { paintOutcome } from './runs.js';
import { VIA, WHY } from './start.js';

/** One line, or a few, per thing that happens. Agent text is shown, never obeyed. */
export function noticeLines(context: Context, notice: WorkNotice): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 16);
  switch (notice.type) {
    case 'skipped':
      return [
        `${p.bold(notice.ticket)} ${p.yellow('skipped')}: ${notice.message}`,
        p.dim(`  ${notice.hint}`),
      ];
    case 'paused': {
      const { day } = notice;
      const reserved =
        day.reserved > 0 ? `, and the runs going may spend ${dollars(day.reserved)} more` : '';
      const when =
        day.frees === null
          ? 'once the runs going now end'
          : `from ${day.frees}, as that spending ages out`;
      return [
        p.yellow(
          `New runs wait: agents here spent ${dollars(day.spent)} in the last 24 hours${reserved}, against a ceiling of ${dollars(day.ceiling)} a day.`,
        ),
        p.dim(`  They can start ${when}, or raise conductor.daily_budget_usd.`),
      ];
    }
    case 'resumed':
      return ['There is room under the daily ceiling again.'];
    case 'waiting':
      return [
        `${p.bold(notice.ticket)} waits: ${notice.on.join(', ')} ${notice.on.length === 1 ? 'is' : 'are'} approved, and not merged into ${notice.base} yet.`,
        p.dim(
          `  It starts once ${notice.on.length === 1 ? 'it is' : 'they are'}. \`clara approve ${notice.on[0]}\` lands it again after a refusal.`,
        ),
      ];
    case 'ended':
      return [];
    case 'idle':
      return [p.dim('Nothing to work now. Watching the board; Ctrl-C stops.')];
    case 'run':
      break;
  }
  const id = p.bold(notice.ticket);
  const event = notice.notice;
  switch (event.type) {
    case 'run': {
      const { run } = event;
      const model = run.model === null ? '' : ` with ${run.model}`;
      const carries = event.resumes ? ', carrying on its last session' : '';
      return [
        `${id} goes to ${p.bold(`agent:${run.agent}`)}${model} ${p.dim(`(${VIA[event.via]}${carries})`)}`,
      ];
    }
    case 'attempt':
      return event.n === 1 ? [] : [`${id} attempt ${event.n}: ${WHY[event.why]}`];
    case 'new_session':
      return [`${id} ${p.yellow('starts a new session')}: the agent no longer has the old one.`];
    case 'setup':
      return event.result.passed ? [] : [`${id} ${p.red('✗')} setup ${event.result.name} failed`];
    case 'check': {
      const { result } = event;
      if (result.passed) return [];
      const exit = result.exit_code === null ? '' : p.dim(` (exit ${result.exit_code})`);
      return [`${id} ${p.red('✗')} check ${result.name} failed${exit}`];
    }
    case 'agent': {
      const agent = event.event;
      if (agent.type === 'permission_denied') {
        return [`${id} ${p.yellow('refused')} ${firstLine(agent.summary, room)}`];
      }
      if (agent.type === 'error')
        return [`${id} ${p.red('error')} ${firstLine(agent.message, room)}`];
      return [];
    }
    case 'checks':
      return [];
    case 'finished': {
      const { run } = event;
      const outcome = run.outcome ?? 'crashed';
      const spent = p.dim(
        ` · ${plural(run.attempts.length, 'attempt')}, ${took(run)}, ${dollars(run.usage.cost_usd)}`,
      );
      const good = outcomeTone(outcome) === 'good';
      const said = good || run.reason === null ? '' : `: ${firstLine(run.reason, room)}`;
      const word = good ? `✓ ${ENDED[outcome]}` : ENDED[outcome];
      const by = run.purpose === 'review' ? `${p.dim(`review by agent:${run.agent}`)} ` : '';
      return [`${id} ${by}${paintOutcome(context, outcome, word)}${said}${spent}`];
    }
    case 'review':
      return [
        `${id} goes to ${p.bold(`agent:${event.run.agent}`)} for review ${p.dim('(read-only)')}`,
      ];
    case 'review_skipped':
      return [`${id} ${p.yellow('no second opinion')}: ${firstLine(event.reason, room)}`];
    case 'ask':
      return askLines(context, event.ask, `${id} `);
    case 'answered':
      return [answeredLine(context, event.ask, `${id} `)];
  }
}

/** What the loop did, in one line, and what to do about what is left. */
function summaryLines(
  context: Context,
  result: { runs: RunRecord[]; skipped: unknown[]; paused: boolean; stopped: boolean },
): string[] {
  const p = context.printer.paint;
  const lines: string[] = [];
  if (result.runs.length === 0) {
    if (!result.paused) {
      lines.push(
        result.skipped.length === 0
          ? 'Nothing to work: no ticket is ready for an agent.'
          : 'Nothing was started.',
        p.dim('clara work --dry-run shows what waits, and on what.'),
      );
    }
  } else {
    // Outcomes in one order every time, the good one first, whatever order the runs ended in.
    const tally = (runs: RunRecord[]) =>
      (Object.keys(ENDED) as RunOutcome[])
        .map(
          (outcome) =>
            [
              ENDED[outcome],
              runs.filter((run) => (run.outcome ?? 'crashed') === outcome).length,
            ] as const,
        )
        .filter(([, count]) => count > 0)
        .map(([word, count]) => `${count} ${word}`)
        .join(', ');
    const work = result.runs.filter((run) => run.purpose !== 'review');
    const reviews = result.runs.filter((run) => run.purpose === 'review');
    const spent = result.runs.reduce((sum, run) => sum + run.usage.cost_usd, 0);
    const said = [`${plural(work.length, 'run')}: ${tally(work)}.`];
    if (reviews.length > 0) said.push(`${plural(reviews.length, 'review')}: ${tally(reviews)}.`);
    lines.push(`${said.join(' ')} ${dollars(spent)} in all.`);
    if (result.runs.some((run) => run.outcome === 'blocked')) {
      lines.push(
        p.dim(
          'Answer a blocked ticket with clara answer <id> "<answer>", and the next loop carries it on.',
        ),
      );
    }
  }
  if (result.paused)
    lines.push(p.yellow('Work is left that the daily ceiling keeps from starting.'));
  if (result.stopped) lines.push('You stopped the loop.');
  return lines;
}

function planJson(plan: WorkPlan) {
  return {
    waves: plan.waves.map((wave) =>
      wave.map(({ ticket, choice, carriesOn }) => ({
        id: ticket.id,
        title: ticket.title,
        agent: choice === null ? null : `agent:${choice.agent}`,
        model: choice?.model ?? null,
        via: choice?.via ?? 'router',
        carries_on: carriesOn,
      })),
    ),
    waiting: plan.waiting.map(({ ticket, on }) => ({ id: ticket.id, title: ticket.title, on })),
    unrouted: plan.unrouted.map(({ ticket, reason }) => ({
      id: ticket.id,
      title: ticket.title,
      reason,
    })),
    review_mode: plan.reviewMode,
    max_parallel: plan.maxParallel,
  };
}

function planLines(context: Context, plan: WorkPlan): string[] {
  const p = context.printer.paint;
  const columns = context.printer.columns;
  const lines: string[] = [];
  plan.waves.forEach((wave, index) => {
    const together = wave.length > 1 ? p.dim(` · ${wave.length} can run together`) : '';
    lines.push(p.bold(`Wave ${index + 1}`) + together);
    const rows = wave.map(({ ticket, choice, carriesOn }) => [
      `  ${p.bold(ticket.id)}`,
      ticket.title,
      choice === null
        ? p.dim('the router chooses')
        : `agent:${choice.agent}${choice.model === null ? '' : ` ${p.dim(choice.model)}`}`,
      carriesOn ? p.dim('carries on') : '',
    ]);
    lines.push(...table(rows, columns, 1), '');
  });
  if (plan.waiting.length > 0) {
    lines.push(p.bold('Waiting on work outside the plan'));
    const rows = plan.waiting.map(({ ticket, on }) => [
      `  ${p.bold(ticket.id)}`,
      ticket.title,
      p.dim(`on ${on.join(', ')}`),
    ]);
    lines.push(...table(rows, columns, 1), '');
  }
  if (plan.unrouted.length > 0) {
    lines.push(p.bold('No agent takes these'));
    for (const { ticket, reason } of plan.unrouted) {
      lines.push(`  ${p.bold(ticket.id)} ${ticket.title}`, p.dim(`    ${reason}`));
    }
    lines.push('');
  }
  if (plan.waves.length === 0) {
    lines.push('Nothing to work: no ticket is ready for an agent.');
  } else {
    const total = plan.waves.reduce((sum, wave) => sum + wave.length, 0);
    lines.push(
      `${plural(total, 'ticket')} in ${plural(plan.waves.length, 'wave')}, up to ${plan.maxParallel} runs at once.`,
    );
    if (plan.waves.length > 1 && plan.reviewMode !== 'gates') {
      lines.push(
        p.dim(
          `Under review.mode ${plan.reviewMode}, a wave starts once the work it waits on is approved.`,
        ),
      );
    }
  }
  lines.push(p.dim('This was a dry run: nothing was started.'));
  return lines;
}

function maxOf(input: Record<string, unknown>): number | undefined {
  if (input.max === undefined) return undefined;
  const max = Number(input.max);
  if (!Number.isInteger(max) || max < 1 || max > 32) {
    throw fail('INVALID_INPUT', '--max must be a whole number from 1 to 32.', 'Write --max 3.');
  }
  return max;
}

interface RoutineMade {
  name: string;
  title: string;
  occurrence: string;
  ticket: string | null;
}

export async function runWork(context: Context, input: Record<string, unknown>): Promise<number> {
  const watch = input.watch === true;
  const once = input.once === true;
  const max = maxOf(input);
  const runtime: Runtime = input.runtime === 'actions' ? 'actions' : 'local';
  if (watch && once) {
    throw fail(
      'INVALID_INPUT',
      '--watch and --once ask for opposite things.',
      'Use --watch to keep looking for work, or --once to work what is ready now and end.',
    );
  }
  const session = context.session();
  const adapters = context.io.agents?.() ?? builtInAdapters();
  const clock = session.env.clock;

  if (input.dry_run === true) {
    const board = await loadBoard(session.storage);
    const runs = session.local === undefined ? [] : (await runStore(session.local).list()).runs;
    const plan = await planWork(board, runs, {
      now: clock.now(),
      adapters: adapters.map((adapter) => adapter.id),
      runtime,
    });
    if (max !== undefined) plan.maxParallel = max;
    if (context.globals.json) context.json(planJson(plan));
    else if (!context.globals.quiet) context.out(planLines(context, plan));
    return 0;
  }

  const by = await context.actor();
  if (isAgentActor(by)) {
    throw fail(
      'PERSON_ONLY',
      'Only a person starts agents on the board.',
      'Ask a person on this machine to run clara work.',
      { actor: by },
    );
  }
  const self = context.io.self;
  if (self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agents.',
      'Run clara work from the clara command itself.',
    );
  }
  const board = await boardCommands(context);
  const { commands } = board;
  if (commands.length > 0) await ensureTrusted(context, commands, everything(board));

  const human = !context.globals.json && !context.globals.quiet;
  const p = context.printer.paint;
  // Ctrl-C stops every run as a person stopping it, and the loop ends once they have.
  const stop = new AbortController();
  let ended = false;
  void context.io.until?.().then(() => {
    if (ended) return;
    if (human) context.out([p.yellow('Stopping every run…')]);
    stop.abort();
  });
  if (human) {
    const most = max ?? (await loadBoard(session.storage)).config.conductor.max_parallel;
    const how = watch ? ', watching for more' : once ? ', only what is ready now' : '';
    context.out([
      p.dim(
        `Working the board: up to ${plural(most, 'run')} at once${how}. Ctrl-C stops every run.`,
      ),
    ]);
  }

  const labelled = new Set<string>();
  // The routines' tickets due today, made once a day: on the first look, and with --watch on
  // the first look of each new UTC day.
  let routinesDay: string | undefined;
  const routines = async () => {
    const today = clock.now().toISOString().slice(0, 10);
    if (today === routinesDay) return;
    routinesDay = today;
    if ((await loadBoard(session.storage)).config.routines.length === 0) return;
    const op = findOperation('routine.run') as AnyOperation;
    const made = (await context.call<{ created: RoutineMade[] }>(op, {})).value;
    if (!human) return;
    for (const routine of made.created) {
      context.out([
        `${p.bold(routine.ticket ?? '')} ${routine.title} ${p.dim(`made by the routine ${routine.name}, due ${routine.occurrence}`)}`,
      ]);
    }
  };

  const result = await work({
    root: context.place.root,
    home: claraHome(context.io.env),
    session,
    env: context.io.env,
    adapters,
    mcp: (env) => {
      const command = self();
      return { command: command.command, args: [...command.args, 'mcp'], env };
    },
    by,
    signal: stop.signal,
    ...(watch && { watch }),
    ...(once && { once }),
    ...(max !== undefined && { maxParallel: max }),
    runtime,
    beforeLook: routines,
    onNotice(notice) {
      if (!human) return;
      context.out(noticeLines(context, notice));
      // An adapter never run against its real CLI says so, once, the first time it starts (B5).
      if (notice.type === 'run' && notice.notice.type === 'run') {
        const { title, experimental } = notice.notice.adapter;
        if (experimental && !labelled.has(title)) {
          labelled.add(title);
          context.out([context.printer.paint.yellow(`  ${title}'s adapter is ${EXPERIMENTAL}.`)]);
        }
      }
    },
  });
  ended = true;

  if (context.globals.json) context.json(result);
  else if (human) context.out(['', ...summaryLines(context, result)]);
  // A script learns whether every run handed its work in, whatever its reviewer said, and nothing
  // was left for lack of budget.
  const clean = result.runs.every((run) => run.purpose === 'review' || run.outcome === 'review');
  return clean && !result.paused ? 0 : 1;
}
