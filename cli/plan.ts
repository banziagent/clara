/**
 * `clara plan`: an agent reads the idea, the board and the accepted notes, read-only, and
 * proposes a plan through `clara_plan_propose` (D10, D-120). The planner does the work
 * (library/conductor/planner.ts); this command asks for trust in the terminal first, prints
 * the run as it goes, stops it on Ctrl-C, and prints the plan it proposed as a tree.
 */
import { EXPERIMENTAL } from '../library/conductor/adapter.js';
import { builtInAdapters } from '../library/conductor/adapters/index.js';
import { type PlanNotice, planRun } from '../library/conductor/planner.js';
import { claraHome } from '../library/conductor/trust.js';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import type { PlanRunRecord } from '../library/model/run.js';
import type { PlanShown } from '../library/ops/plan.js';
import { findOperation } from '../library/ops/registry.js';
import { boardCommands, ensureTrusted } from './gates.js';
import { planLines } from './plan-print.js';
import { dollars, firstLine, indent, took } from './print.js';
import type { Context } from './run.js';

/** What a person sees of the run as it goes. Agent text is shown, never obeyed. */
function noticeLines(context: Context, notice: PlanNotice): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 6);
  switch (notice.type) {
    case 'started': {
      const { run } = notice;
      return [
        `${p.bold(`agent:${run.agent}`)} ${run.update ? 'compares the idea with the board' : 'plans from the idea'}${run.model === null ? '' : ` with ${run.model}`}`,
        p.dim('  It reads the repository and the board, and can change neither.'),
      ];
    }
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
    case 'finished':
      return [];
  }
}

/** How a run that proposed nothing ended. */
function emptyLines(context: Context, run: PlanRunRecord, stoppedHere: boolean): string[] {
  const p = context.printer.paint;
  const spent = `${took(run)}, ${dollars(run.usage.cost_usd)}`;
  const reason = run.reason ?? '';
  const who = `agent:${run.agent}`;
  const output = p.dim(`The agent's output is in .clara/.local/runs/${run.id}.log.`);
  switch (run.outcome) {
    case 'none':
      return [
        p.yellow(`${who} proposed no plan. ${spent}.`),
        ...indent(reason),
        p.dim('Say more in the idea with clara idea, then clara plan again.'),
      ];
    case 'stopped':
      return stoppedHere
        ? [`You stopped the plan run. ${spent}.`]
        : [p.yellow(`The plan run stopped. ${spent}.`), ...indent(reason)];
    case 'limit':
      return [
        p.yellow(`The plan run reached a limit before ${who} proposed a plan. ${spent}.`),
        ...indent(reason),
        output,
      ];
    default:
      return [
        p.red(`The plan run ended without a plan (${run.outcome ?? 'unknown'}). ${spent}.`),
        ...indent(reason),
        output,
      ];
  }
}

export async function runPlan(context: Context, input: Record<string, unknown>): Promise<number> {
  const update = input.update === true;
  const by = await context.actor();
  if (isAgentActor(by)) {
    // An agent in a session of its own proposes with clara_plan_propose; starting another
    // agent would step around its limits, and around the person who chose to spend.
    throw fail(
      'PERSON_ONLY',
      'Only a person starts an agent to plan.',
      'Propose the plan yourself with clara_plan_propose, or ask a person to run clara plan.',
      { actor: by },
    );
  }
  const self = context.io.self;
  if (self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agent.',
      'Run `clara plan` in a terminal, from the installed command.',
    );
  }

  // A plan run runs none of the board's commands; the files the agent loads by itself are
  // asked about when it starts, with everything else the board would have trusted.
  const { commands, files } = await boardCommands(context);
  const all = [...commands, ...files];

  const human = !context.globals.json && !context.globals.quiet;
  const stop = new AbortController();
  let ended = false;
  void context.io.until?.().then(() => {
    if (ended) return;
    if (human) context.out([context.printer.paint.yellow('Stopping the agent…')]);
    stop.abort();
  });

  const result = await planRun({
    root: context.place.root,
    home: claraHome(context.io.env),
    session: context.session(),
    env: context.io.env,
    adapters: context.io.agents?.() ?? builtInAdapters(),
    trust: (own) => ensureTrusted(context, own, all),
    mcp: (env) => {
      const command = self();
      return { command: command.command, args: [...command.args, 'mcp'], env };
    },
    by,
    update,
    ...(typeof input.agent === 'string' && { agent: input.agent }),
    ...(typeof input.model === 'string' && { model: input.model }),
    signal: stop.signal,
    onNotice(notice) {
      if (!human) return;
      if (notice.type === 'started') {
        const adapter = (context.io.agents?.() ?? builtInAdapters()).find(
          (each) => each.id === notice.run.adapter,
        );
        if (adapter?.experimental) {
          context.out([
            ...noticeLines(context, notice),
            context.printer.paint.yellow(`  ${adapter.title}'s adapter is ${EXPERIMENTAL}.`),
          ]);
          return;
        }
      }
      context.out(noticeLines(context, notice));
    },
  });
  ended = true;

  const { run, plan } = result;
  const shown =
    plan === undefined
      ? undefined
      : (
          await context.call<PlanShown>(
            findOperation('plan.show') as Parameters<Context['call']>[0],
            { id: plan.id },
          )
        ).value;
  if (context.globals.json) {
    context.json({ run, ...(shown !== undefined && shown) });
  } else if (human) {
    const p = context.printer.paint;
    if (shown === undefined) context.out(['', ...emptyLines(context, run, stop.signal.aborted)]);
    else {
      context.out([
        '',
        p.green(
          `agent:${run.agent} proposed a plan. ${took(run)}, ${dollars(run.usage.cost_usd)}.`,
        ),
        ...(run.reason === null ? [] : indent(p.dim(run.reason))),
        '',
        ...planLines(context.printer, shown),
      ]);
    }
  } else if (shown !== undefined) {
    context.out([shown.plan.id]);
  }
  return plan === undefined ? 1 : 0;
}
