/**
 * `clara demo` (A6, D-111): Demo 1. It makes a made-up project's repository with a board in a
 * temporary folder, and works it with the real work loop and a scripted agent, playing the
 * project's lead: answering the one question an agent asks, and approving and merging what
 * reaches review. The board opens in a browser, labelled a simulation on every screen, unless
 * --headless asks for the terminal only, as in CI. The folder is removed at the end, unless
 * --keep asks to look around it.
 */

import {
  type DemoNotice,
  driveDemo,
  type PreparedDemo,
  prepareDemo,
} from '../library/conductor/demo.js';
import type { CheckRun } from '../library/conductor/gates.js';
import { fail } from '../library/errors.js';
import { findWebBuild, loadAssets, type RunningServer, startServer } from '../server/index.js';
import { firstLine, plural } from './print.js';
import type { Context } from './run.js';
import { OPENER_TTL_MS, openInBrowser, writeOpener } from './serve.js';
import { noticeLines } from './work.js';

/** How long a headless demo may take before it fails, rather than hang a CI job. */
const HEADLESS_TIMEOUT_MS = 180_000;
/** How long each of an agent's steps takes in a browser, so a person can follow it. */
const WATCH_PACE_MS = 700;
/** How long the lead takes to read a question or a review in a browser before acting. */
const WATCH_PAUSE_MS = 2_500;

/** What the page says on every screen, and the terminal says first. */
export const SIMULATION =
  'This is a simulation: scripted agents, not real ones, are working a made-up project in a temporary folder. No model is called.';

/** The question the ticket's agent asks, from the script. */
function question(demo: PreparedDemo, id: string): string | undefined {
  const ticket = demo.script.tickets.find((each) => each.id === id);
  for (const call of ticket?.script?.calls ?? []) {
    for (const step of call.steps) if ('block' in step) return step.block.question;
  }
  return undefined;
}

function demoLines(context: Context, demo: PreparedDemo, notice: DemoNotice): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 24);
  const lead = demo.script.board.git.name;
  switch (notice.type) {
    case 'work': {
      const work = notice.notice;
      // The loop's own waiting is the lead's to end, here, so it is not news.
      if (work.type === 'idle' || work.type === 'waiting') return [];
      const lines = noticeLines(context, work);
      // A run that ended blocked asked its question on the board: say what it asked.
      if (work.type !== 'run') return lines;
      const blocked = work.notice.type === 'finished' && work.notice.run.outcome === 'blocked';
      const asked = blocked ? question(demo, work.ticket) : undefined;
      return asked === undefined
        ? lines
        : [
            ...lines,
            `${p.bold(work.ticket)} ${p.yellow('asks')} ${lead}: ${firstLine(asked, room)}`,
          ];
    }
    case 'answered':
      return [`${p.bold(notice.ticket)} ${lead} answered: ${firstLine(notice.answer, room)}`];
    case 'approved':
      return [`${p.bold(notice.ticket)} ${p.green('approved')} by ${lead}`];
    case 'landed': {
      const { landed } = notice;
      if (landed.how === 'none') return [`${p.bold(notice.ticket)} not merged: ${landed.why}`];
      if (landed.how === 'pr') return [`${p.bold(notice.ticket)} pull request at ${landed.url}`];
      if (landed.how === 'pr-merge') {
        return [`${p.bold(notice.ticket)} merged pull request #${landed.number}`];
      }
      const into = landed.how === 'epic' ? landed.target : landed.base;
      return [
        `${p.bold(notice.ticket)} merged into ${into} ${p.dim(`(${landed.commit.slice(0, 7)})`)}`,
      ];
    }
    case 'finished':
      return notice.checks.map(
        (check) =>
          `${check.passed ? p.green('✓') : p.red('✗')} check ${check.name} ${check.passed ? 'passes' : 'fails'} on the merged work`,
      );
  }
}

export async function runDemo(context: Context, input: Record<string, unknown>): Promise<number> {
  const headless = input.headless === true;
  const keep = input.keep === true;
  const port = input.port as number | undefined;
  if (headless && port !== undefined) {
    throw fail(
      'INVALID_INPUT',
      '--port is for the board in a browser, and --headless opens none.',
      'Leave out one of them.',
    );
  }
  const until = context.io.until;
  if (!headless && until === undefined) {
    throw fail(
      'INVALID_INPUT',
      'The demo keeps the board open in a browser until it is stopped, and nothing here can stop it.',
      'Run it in a terminal and press Ctrl-C to stop it, or run `clara demo --headless`.',
    );
  }
  const parts = context.io.demo?.();
  const self = context.io.self;
  if (parts === undefined || self === undefined) {
    throw fail(
      'INVALID_INPUT',
      'This Clara cannot start the demo’s scripted agent or its own MCP server.',
      'Run clara demo from the clara command itself.',
    );
  }

  const human = !context.globals.json && !context.globals.quiet;
  const p = context.printer.paint;
  // Ctrl-C from here on stops the demo and removes its folder, even while it is being made.
  const stop = new AbortController();
  const stopped = until?.();
  void stopped?.then(() => {
    if (stop.signal.aborted) return;
    if (human) context.out([p.yellow('Stopping the demo…')]);
    stop.abort();
  });
  const started = Date.now();
  const demo = await prepareDemo(parts.template);
  let server: RunningServer | undefined;
  let opener: ReturnType<typeof writeOpener> | undefined;
  try {
    const { board } = demo.script;
    const scripted = demo.script.tickets.filter((ticket) => ticket.script !== undefined);
    if (human) {
      context.out([
        p.yellow(SIMULATION),
        p.dim(
          'The work is real all the same: Clara’s own work loop starts each agent in a worktree of its own, runs the checks, and merges what the lead approves.',
        ),
        '',
        `${board.git.name} leads ${p.bold(board.name)}, and ${plural(demo.script.agents.length, 'agent')} work ${plural(scripted.length, 'ticket')} of it: ${demo.script.agents.join(', ')}.`,
      ]);
    }

    if (!headless) {
      const build = findWebBuild();
      if (build === undefined) {
        context.warn(
          'The web app is not built here, so the page says so. Build it with `npm run build`, or run `clara demo --headless`.',
        );
      }
      server = await startServer({
        session: demo.session,
        actor: demo.lead,
        simulation: SIMULATION,
        ...(port === undefined ? {} : { port }),
        ...(build === undefined ? {} : { assets: loadAssets(build) }),
        onBug: (error) =>
          context.io.stderr(
            `clara demo hit a bug, and carried on: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
          ),
      });
      if (context.globals.json) {
        context.json({ url: server.url, link: server.link, port: server.port, simulation: true });
      } else if (context.globals.quiet) {
        context.out([server.link]);
      } else {
        context.out([
          '',
          `The board is at ${server.url}, as ${board.git.name}. This link opens it:`,
          '',
          `  ${server.link}`,
          '',
          p.dim('Press Ctrl-C to stop the demo.'),
          '',
        ]);
      }
      opener = writeOpener(server.link);
      const timer = setTimeout(() => opener?.remove(), OPENER_TTL_MS);
      timer.unref();
      const browse = context.io.browse ?? openInBrowser;
      await browse(opener.path).catch((error: Error) =>
        context.warn(`No browser opened (${error.message}). Open the link above yourself.`),
      );
    }

    let answered = 0;
    let merged = 0;
    const checks: CheckRun[] = await driveDemo(demo, {
      env: context.io.env,
      template: parts.template,
      agent: parts.agent,
      mcp: (env) => {
        const command = self();
        return { command: command.command, args: [...command.args, 'mcp'], env };
      },
      pace: headless ? 0 : WATCH_PACE_MS,
      pause: headless ? 0 : WATCH_PAUSE_MS,
      ...(headless ? { timeoutMs: HEADLESS_TIMEOUT_MS } : {}),
      signal: stop.signal,
      onNotice(notice) {
        if (notice.type === 'answered') answered += 1;
        if (notice.type === 'landed' && notice.landed.how === 'merge') merged += 1;
        if (human) context.out(demoLines(context, demo, notice));
      },
    });

    const finished = !stop.signal.aborted;
    const passed = finished && checks.length > 0 && checks.every((check) => check.passed);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (context.globals.json && headless) {
      context.json({
        simulation: true,
        finished,
        passed,
        merged,
        answered,
        checks: checks.map((check) => ({ name: check.name, passed: check.passed })),
        ...(keep ? { root: demo.root, home: demo.home } : {}),
      });
    } else if (human && finished) {
      context.out([
        '',
        `${passed ? p.green('Done') : p.red('Done, but the checks fail')} in ${seconds} s: ${plural(merged, 'ticket')} merged, ${plural(answered, 'question')} answered.`,
      ]);
    }
    if (finished && !headless) {
      if (human) {
        context.out([
          p.dim('The board stays open, so you can look around it. Ctrl-C ends the demo.'),
        ]);
      }
      await stopped;
    }
    return finished && !passed ? 1 : 0;
  } finally {
    stop.abort();
    opener?.remove();
    await server?.close();
    if (!keep) demo.remove();
    else if (human) {
      context.out([
        '',
        `The demo is kept in ${demo.dir}. To look around it:`,
        `  cd ${demo.root} && clara list`,
        `  CLARA_HOME=${demo.home} clara runs`,
      ]);
    }
  }
}
