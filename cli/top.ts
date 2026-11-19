/**
 * `clara top`: the agent runs on this machine as they go (D4, D8). The runs going, with how
 * long each has run, what it spent, its turns and what its agent did last; the tickets
 * `clara work` would start next; the questions runs wait on a person for; and the runs that
 * ended in the last 24 hours. Run records live in `.clara/.local`, which the board's watcher
 * leaves out, so the view reads them again every second as well as when the board changes,
 * and the times move on while it is open.
 *
 * Agent text is shown, never obeyed: every line goes through `forTerminal`.
 */

import { type DailySpend, runStore } from '../library/conductor/runs.js';
import { candidates } from '../library/conductor/work.js';
import { type Ask, askSummary } from '../library/model/ask.js';
import { ENDED, outcomeTone } from '../library/model/outcomes.js';
import type { RunLogLine, RunRecord } from '../library/model/run.js';
import type { Ticket } from '../library/model/types.js';
import { loadBoard } from '../library/ops/load.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import type { Paint } from './colour.js';
import {
  fitSections,
  followBoard,
  type LiveView,
  problemLines,
  runLive,
  type Section,
  type Shown,
  screenLines,
  statusLine,
} from './live.js';
import { colourPriority, dollars, firstLine, plural, table, took } from './print.js';
import type { Context } from './run.js';

/** How often the view reads the runs again, and moves its times on. */
export const TOP_EVERY_MS = 1000;
/** Runs that ended this long ago or less are shown. */
const RECENT_MS = 24 * 60 * 60 * 1000;
/** At most this many ended runs are shown. */
const ENDED_TAIL = 10;
/** The runs read: more than any machine runs in a day. */
const READ_LIMIT = 500;

export interface GoingRun {
  run: RunRecord;
  /** What its agent did last, if anything yet. */
  last?: RunLogLine;
}

export interface ReadyTicket {
  ticket: Pick<Ticket, 'id' | 'title' | 'priority' | 'type' | 'assignee'>;
  /** An agent holds it and carries on where its last run left off. */
  carriesOn: boolean;
}

/** What `clara top` reads each time. */
export interface TopState {
  going: GoingRun[];
  ready: ReadyTicket[];
  waiting: Ask[];
  /** Ended in the last 24 hours, newest first. */
  ended: RunRecord[];
  day: DailySpend;
}

/** What one event says, in a line. */
export function activity(line: RunLogLine): string {
  const event = line.event;
  const text = (key: string): string =>
    typeof event[key] === 'string' ? (event[key] as string) : '';
  switch (event.type) {
    case 'session':
      return 'started its session';
    case 'text':
      return text('text').trim().split('\n')[0] ?? '';
    case 'tool':
      return text('summary');
    case 'permission_request':
      return `asks ${text('summary')}`;
    case 'permission_denied':
      return `refused ${text('summary')}`;
    case 'usage': {
      const turns =
        typeof event.turns === 'number' ? plural(event.turns, 'turn') : 'turns not given';
      return typeof event.cost_usd === 'number' ? `${turns}, ${dollars(event.cost_usd)}` : turns;
    }
    case 'result':
      return `${event.ok === true ? 'done' : 'stopped'} ${text('text')}`.trim();
    case 'error':
      return `error ${text('message')}`.trim();
    default:
      return event.type;
  }
}

function stateWord(p: Paint, run: RunRecord): string {
  if (run.state !== 'finished') return p.cyan(run.state);
  const outcome = run.outcome ?? 'crashed';
  const word = ENDED[outcome];
  const tone = outcomeTone(outcome);
  return tone === 'good' ? p.green(word) : tone === 'wait' ? p.yellow(word) : p.red(word);
}

const agentOf = (p: Paint, run: RunRecord): string =>
  `agent:${run.agent}${run.purpose === 'review' ? p.dim(' (review)') : ''}`;

/** The view's sections, laid out for `width`. */
export function topSections(p: Paint, state: TopState, now: Date, width: number): Section[] {
  const more = (what: string) => (hidden: number) => p.dim(`  and ${hidden} more: ${what}`);
  const sections: Section[] = [
    {
      header: `${p.bold('Going')} ${p.dim(`(${state.going.length})`)}`,
      size: state.going.length,
      rows: (count) =>
        table(
          state.going
            .slice(0, count)
            .map(({ run, last }) => [
              `  ${p.bold(run.ticket)}`,
              stateWord(p, run),
              agentOf(p, run),
              took(run, now),
              dollars(run.usage.cost_usd),
              plural(run.usage.turns, 'turn'),
              last === undefined
                ? p.dim('nothing yet')
                : `${p.dim(`${took({ started: last.ts, ended: null }, now)} ago`)} ${firstLine(activity(last), width)}`,
            ]),
          width,
          6,
        ),
      more: more('clara runs lists them'),
    },
    {
      header: `${p.bold('Ready for an agent')} ${p.dim(`(${state.ready.length}) · clara work starts these`)}`,
      size: state.ready.length,
      rows: (count) =>
        table(
          state.ready
            .slice(0, count)
            .map(({ ticket, carriesOn }) => [
              `  ${p.bold(ticket.id)}`,
              colourPriority(p, ticket.priority),
              ticket.type === 'task' ? ticket.title : `${p.dim(`${ticket.type}:`)} ${ticket.title}`,
              carriesOn ? p.dim(`carries on, ${ticket.assignee ?? ''}`) : (ticket.assignee ?? ''),
            ]),
          width,
          2,
        ),
      more: more('clara next lists what is ready'),
    },
  ];
  if (state.waiting.length > 0) {
    sections.push({
      header: `${p.bold(p.yellow('Waiting for you'))} ${p.dim(`(${state.waiting.length}) · clara allow <id> or clara deny <id> "why", in another terminal`)}`,
      size: state.waiting.length,
      rows: (count) =>
        table(
          state.waiting
            .slice(0, count)
            .map((ask) => [`  ${p.bold(ask.ticket)}`, `${p.yellow('asks')} ${askSummary(ask)}`]),
          width,
          1,
        ),
      more: more('clara runs lists them'),
    });
  }
  sections.push({
    header: `${p.bold('Ended in the last 24 hours')} ${p.dim(`(${state.ended.length})`)}`,
    size: state.ended.length,
    cap: ENDED_TAIL,
    rows: (count) =>
      table(
        state.ended
          .slice(0, count)
          .map((run) => [
            `  ${p.bold(run.ticket)}`,
            stateWord(p, run),
            agentOf(p, run),
            took(run, now),
            dollars(run.usage.cost_usd),
            plural(run.usage.turns, 'turn'),
            p.dim(firstLine(run.reason ?? '', width)),
          ]),
        width,
        6,
      ),
    more: more('clara runs lists them'),
  });
  return sections;
}

/** The view as one screen, or one frame in a pipe when `height` is Infinity. */
export function topScreen(
  p: Paint,
  shown: Shown<TopState>,
  width: number,
  height: number,
): string[] {
  const { day } = shown.state;
  const head = [
    ...problemLines(p, shown),
    `${p.bold('Agent runs on this machine')} ${p.dim(`· ${dollars(day.spent)} spent in the last 24 hours, of a ${dollars(day.ceiling)} daily ceiling`)}`,
    '',
  ];
  const status = statusLine(p, shown, [`now ${shown.now.toISOString().slice(11, 19)} UTC`]);
  const body = [
    ...head,
    ...fitSections(topSections(p, shown.state, shown.now, width), height - 1 - head.length),
  ];
  return screenLines(p, body, status, width, height);
}

/** `clara top`. */
export async function runTop(context: Context): Promise<number> {
  const list = findOperation('run.list') as AnyOperation;
  const session = context.session();
  const view: LiveView<TopState> = {
    async look() {
      const listed = await context.call<{ runs: RunRecord[]; day: DailySpend; waiting: Ask[] }>(
        list,
        { limit: READ_LIMIT },
        { silent: true },
      );
      const { runs, day, waiting } = listed.value;
      // run.list has said there is a local folder: it refuses a board without one.
      const store = runStore(session.local as NonNullable<typeof session.local>, {
        env: context.io.env,
      });
      const going: GoingRun[] = [];
      for (const run of runs) {
        if (run.state === 'finished') continue;
        const last = (await store.events(run.id)).at(-1);
        going.push(last === undefined ? { run } : { run, last });
      }
      const now = session.env.clock.now().getTime();
      const ended = runs.filter(
        (run) =>
          run.state === 'finished' &&
          run.ended !== null &&
          now - Date.parse(run.ended) <= RECENT_MS,
      );
      const board = await loadBoard(session.storage, session.cache);
      const ready = candidates(board, runs).map(({ ticket, carriesOn }) => ({
        ticket: {
          id: ticket.id,
          title: ticket.title,
          priority: ticket.priority,
          type: ticket.type,
          ...(ticket.assignee !== undefined && { assignee: ticket.assignee }),
        },
        carriesOn,
      }));
      return { going, ready, waiting, ended, day };
    },
    json: (state) => ({
      going: state.going.map(({ run, last }) => ({ run, last: last ?? null })),
      ready: state.ready.map(({ ticket, carriesOn }) => ({ ...ticket, carries_on: carriesOn })),
      waiting: state.waiting,
      ended: state.ended,
      day: state.day,
    }),
    render: (shown, width, height) => topScreen(context.printer.paint, shown, width, height),
    follow: (changed) => followBoard(context, changed),
    everyMs: TOP_EVERY_MS,
  };
  return runLive(context, view);
}
