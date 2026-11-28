/**
 * The commands that read how work goes (D11, D-118): `stats`, `retro`, `forecast`, `scorecard`, and
 * `board --at`, the board as it stood at a past moment. Each runs one operation and says
 * what it found in sentences and small tables; `--json` gives the operation's value as it is.
 */
import { fail } from '../library/errors.js';
import { tokenAmount } from '../library/format/tokens.js';
import type { FlowReport, Spread } from '../library/insights/flow.js';
import type { Forecast, ForecastPoint } from '../library/insights/forecast.js';
import type { Scorecard, ScorecardRow } from '../library/insights/scorecard.js';
import type { WorkReport } from '../library/insights/work.js';
import { STATUSES, type Status } from '../library/model/types.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { jsonForTerminal } from './colour.js';
import { colourStatus, heading, plural, table } from './print.js';
import type { Context } from './run.js';

type Input = Record<string, unknown>;

async function value<T>(context: Context, name: string, input: Input): Promise<T> {
  return (await context.call<T>(findOperation(name) as AnyOperation, input)).value;
}

/** The fields the person gave, without the ones the command handles itself. */
function given(input: Input, ...own: string[]): Input {
  return Object.fromEntries(
    Object.entries(input).filter(([key, field]) => field !== undefined && !own.includes(key)),
  );
}

/** A whole number with commas between thousands: 10,000. */
const grouped = (count: number) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A date as people say it: `Thu 26 Nov`, with the year when it is not this one. Written out
 * here rather than by the runtime's locale data, which differs from one build of Node to the
 * next.
 */
export function spoken(date: string, today: Date): string {
  const at = new Date(`${date}T00:00:00Z`);
  const year = at.getUTCFullYear();
  const words = `${WEEKDAYS[at.getUTCDay()]} ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
  return year === today.getUTCFullYear() ? words : `${words} ${year}`;
}

// ------------------------------------------------------------------------------------------
// stats
// ------------------------------------------------------------------------------------------

export async function stats(context: Context, input: Input): Promise<number> {
  const report = await value<FlowReport>(context, 'insights.flow', given(input));
  if (context.globals.json) {
    context.json(report);
    return 0;
  }
  const p = context.printer.paint;
  const lines = [p.bold(`Flow over the last ${days(report.days)}, ${report.from} to ${report.to}`)];
  if (report.done === 0) {
    lines.push(
      '',
      `Nothing was done in these ${days(report.days)}. ${report.wip} ${report.wip === 1 ? 'ticket is' : 'tickets are'} in progress, blocked or in review now.`,
      p.dim('Look further back with --days 90, or finish a ticket and ask again.'),
    );
    context.out(lines);
    return 0;
  }
  lines.push(
    '',
    `${plural(report.done, 'ticket')} done, ${plural(report.points_done, 'point')}, ${report.per_week} a week. ${report.wip} in progress, blocked or in review now.`,
    '',
  );
  const cell = (spread: Spread, key: 'p50' | 'p85' | 'p95') => {
    const found = spread[key];
    return found === null ? p.dim('-') : `${found}d`;
  };
  const row = (label: string, spread: Spread) => [
    `  ${label}`,
    cell(spread, 'p50'),
    cell(spread, 'p85'),
    cell(spread, 'p95'),
    p.dim(plural(spread.count, 'ticket')),
  ];
  lines.push(
    ...table(
      [
        ['', p.dim('median'), p.dim('85%'), p.dim('95%'), ''],
        row('Cycle time', report.cycle_time),
        row('Lead time', report.lead_time),
        row('In review', report.review_time),
        row('Blocked', report.blocked_time),
      ],
      context.printer.columns,
      0,
    ),
  );
  lines.push(
    p.dim(
      '  Cycle time runs from first in progress to done, lead time from created to done. 85% of tickets took no longer than the 85% column.',
    ),
  );
  if (report.velocity.length > 0) {
    lines.push('', heading(p, 'Velocity of the last closed sprints'));
    lines.push(
      ...table(
        report.velocity.map((sprint) => [
          `  ${p.bold(sprint.sprint)}`,
          sprint.name,
          `${sprint.done} of ${plural(sprint.committed, 'point')}`,
          p.dim(`${sprint.tickets_done} of ${plural(sprint.tickets, 'ticket')}`),
        ]),
        context.printer.columns,
        1,
      ),
    );
  }
  context.out(lines);
  return 0;
}

// ------------------------------------------------------------------------------------------
// retro
// ------------------------------------------------------------------------------------------

const WAY_WORDS = {
  todo: 'To do',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'In review',
} as const;

/** Hours as they read best: hours up to two days, then days, to one decimal. */
export function took(hours: number): string {
  if (hours < 48) return `${hours < 10 ? hours : Math.round(hours)}h`;
  return `${Math.round(hours / 2.4) / 10}d`;
}

const percent = (rate: number | null) => (rate === null ? '-' : `${Math.round(rate * 100)}%`);

export async function retro(context: Context, input: Input): Promise<number> {
  const report = await value<WorkReport>(context, 'insights.work', given(input));
  if (context.globals.json) {
    context.json(report);
    return 0;
  }
  const p = context.printer.paint;
  const columns = context.printer.columns;
  const lines = [
    p.bold(`How the work went over the last ${days(report.days)}, ${report.from} to ${report.to}`),
  ];
  const { rework } = report;
  if (rework.done === 0) {
    lines.push(
      '',
      `Nothing was done in these ${days(report.days)}.`,
      p.dim('Look further back with --days 90, or finish a ticket and ask again.'),
    );
  } else {
    lines.push(
      '',
      rework.sent_back === 0
        ? `${plural(rework.done, 'ticket')} done, none sent back.`
        : `${plural(rework.done, 'ticket')} done; ${rework.sent_back} sent back (${percent(rework.rate)}), ${plural(rework.rounds, 'time')} in all.`,
    );
    const cell = (found: number | null) => (found === null ? p.dim('-') : took(found));
    if (report.waiting.count > 0 && report.waiting.p50 !== null) {
      lines.push(
        `Waiting for a person, median a ticket: ${took(report.waiting.p50)} ${p.dim('(in review, blocked, or a chat waiting)')}.`,
      );
    }
    if (report.tokens.per_ticket.count > 0 && report.tokens.per_ticket.p50 !== null) {
      lines.push(
        `Tokens, median a ticket: ${tokenAmount(report.tokens.per_ticket.p50)} ${p.dim(`(of ${plural(report.tokens.per_ticket.count, 'ticket')} that reported them)`)}.`,
      );
    }
    lines.push('', heading(p, 'Time in each status, for the tickets done'));
    lines.push(
      ...table(
        [
          ['', p.dim('median'), p.dim('85%'), p.dim('95%'), ''],
          ...(Object.keys(WAY_WORDS) as (keyof typeof WAY_WORDS)[])
            .filter((status) => report.status_time[status].count > 0)
            .map((status) => {
              const spread = report.status_time[status];
              return [
                `  ${WAY_WORDS[status]}`,
                cell(spread.p50),
                cell(spread.p85),
                cell(spread.p95),
                p.dim(plural(spread.count, 'ticket')),
              ];
            }),
        ],
        columns,
        0,
      ),
    );
    if (report.estimates.length > 0) {
      lines.push('', heading(p, 'Estimates against time, first in progress to done'));
      lines.push(
        ...table(
          [
            ['', p.dim('median'), p.dim('85%'), ''],
            ...report.estimates.map((row) => [
              `  ${plural(row.points, 'point')}`,
              cell(row.cycle_time.p50),
              cell(row.cycle_time.p85),
              p.dim(plural(row.cycle_time.count, 'ticket')),
            ]),
          ],
          columns,
          0,
        ),
      );
    }
  }
  if (report.sprints.length > 0) {
    lines.push('', heading(p, 'Scope of the last closed sprints'));
    lines.push(
      ...table(
        report.sprints.map((sprint) => {
          const moved = sprint.at_close - sprint.committed;
          return [
            `  ${p.bold(sprint.sprint)}`,
            sprint.name,
            `${sprint.committed} to ${plural(sprint.at_close, 'point')}${moved === 0 ? '' : p.dim(` (${moved > 0 ? '+' : ''}${moved})`)}`,
            `${sprint.done} done`,
            p.dim(sprint.returned === 0 ? 'nothing handed back' : `${sprint.returned} handed back`),
          ];
        }),
        columns,
        1,
      ),
    );
  }
  if (report.chats.length > 0) {
    lines.push('', heading(p, 'Chats by model and effort'));
    lines.push(
      ...table(
        [
          ['', '', p.dim('chats'), p.dim('done'), p.dim('first pass'), p.dim('open, median')],
          ...report.chats.map((row) => [
            `  ${row.model ?? p.dim('no model')}`,
            row.effort ?? p.dim('-'),
            String(row.chats),
            String(row.done),
            percent(row.first_pass_rate),
            row.hours.p50 === null ? p.dim('-') : took(row.hours.p50),
          ]),
        ],
        columns,
        0,
      ),
    );
    lines.push(p.dim('  A ticket counts for the model and effort of its last chat.'));
  }
  if (report.tokens.models.length > 0) {
    lines.push('', heading(p, 'Tokens by agent and model'));
    lines.push(
      ...table(
        [
          [
            '',
            p.dim('chats'),
            p.dim('runs'),
            p.dim('input'),
            p.dim('output'),
            p.dim('cache read'),
            p.dim('cache write'),
            p.dim('all'),
          ],
          ...report.tokens.models.map((row) => [
            `  ${row.model}`,
            String(row.chats),
            String(row.runs),
            tokenAmount(row.input),
            tokenAmount(row.output),
            tokenAmount(row.cache_read),
            tokenAmount(row.cache_write),
            tokenAmount(row.total),
          ]),
        ],
        columns,
        0,
      ),
    );
    lines.push(
      p.dim('  As Claude Code and the runs reported them; never an estimate, never money.'),
    );
  }
  context.out(lines);
  return 0;
}

// ------------------------------------------------------------------------------------------
// forecast
// ------------------------------------------------------------------------------------------

interface ForecastResult {
  scope: string;
  sprint?: string;
  query?: string;
  left: string[];
  forecast: Forecast;
}

export async function forecast(context: Context, input: Input): Promise<number> {
  const result = await value<ForecastResult>(context, 'insights.forecast', given(input));
  if (context.globals.json) {
    context.json(result);
    return 0;
  }
  const p = context.printer.paint;
  const today = context.session().env.clock.now();
  const outcome = result.forecast;
  const lines = [
    p.bold(`Forecast for ${result.scope}: ${plural(result.left.length, 'ticket')} left`),
    '',
  ];
  if ('cannot' in outcome) {
    lines.push(outcome.cannot);
    if (outcome.remaining > 0) {
      lines.push(p.dim('Look further back with --history-days 90, or finish a ticket first.'));
    }
    context.out(lines);
    return 0;
  }
  const when = (point: ForecastPoint) =>
    point.days === null || point.date === null
      ? 'not within ten years at the recent pace'
      : point.days === 0
        ? 'by the end of today'
        : `by ${spoken(point.date, today)} ${p.dim(`(in ${days(point.days)})`)}`;
  lines.push(
    ...table(
      [
        ['  50% likely', when(outcome.p50)],
        ['  80% likely', when(outcome.p80)],
        ['  95% likely', when(outcome.p95)],
      ],
      context.printer.columns,
      1,
    ),
  );
  if (outcome.by !== undefined) {
    const percent = Math.round(outcome.by.chance * 100);
    lines.push(
      '',
      `Finishing by the sprint's end, ${spoken(outcome.by.date, today)}: ${percent}% likely.`,
    );
  }
  lines.push(
    '',
    p.dim(
      `From the ${plural(outcome.done_in_history, 'ticket')} done in the last ${days(outcome.history_days)}, over ${grouped(outcome.trials)} simulated futures with seed ${outcome.seed}. The same log, seed and day give the same dates.`,
    ),
  );
  context.out(lines);
  return 0;
}

// ------------------------------------------------------------------------------------------
// scorecard
// ------------------------------------------------------------------------------------------

export async function scorecard(context: Context, input: Input): Promise<number> {
  const result = await value<Scorecard & { since?: string }>(
    context,
    'insights.scorecard',
    given(input, 'export'),
  );
  if (input.export === true) {
    // One JSON object a line: what a router reads, whatever --json says.
    context.out(result.hand_ins.map((handIn) => jsonForTerminal(JSON.stringify(handIn))));
    return 0;
  }
  if (context.globals.json) {
    context.json(result);
    return 0;
  }
  const p = context.printer.paint;
  const span = result.since === undefined ? 'all time' : `the last ${result.since}`;
  const lines = [p.bold(`Agents and models, ${span}`), ''];
  if (result.rows.length === 0) {
    lines.push(
      'No agent has handed in work or finished a run in this time.',
      p.dim('Start one with `clara start <id>`, or connect one with `clara mcp`.'),
    );
    context.out(lines);
    return 0;
  }
  const none = p.dim('-');
  const money = (amount: number | null) => (amount === null ? none : `$${amount.toFixed(2)}`);
  // Without a run Clara started there is no spend to read, which is not the same as none.
  const spent = (row: ScorecardRow, amount: number | null) =>
    row.runs === 0 ? none : money(amount);
  const rate = (row: ScorecardRow) =>
    row.first_pass_rate === null
      ? none
      : `${Math.round(row.first_pass_rate * 100)}% ${p.dim(`(${row.first_pass} of ${row.judged})`)}`;
  lines.push(
    ...table(
      [
        [
          '',
          '',
          p.dim('finished'),
          p.dim('first pass'),
          p.dim('avg time'),
          p.dim('runs'),
          p.dim('spend'),
          p.dim('a ticket'),
          p.dim('a point'),
        ],
        ...result.rows.map((row) => [
          `  ${p.bold(row.agent)}`,
          row.model ?? p.dim('own session'),
          `${row.finished} of ${row.handed_in}`,
          rate(row),
          row.avg_hours === null ? none : `${row.avg_hours}h`,
          String(row.runs),
          spent(row, row.spend_usd),
          spent(row, row.avg_spend_usd),
          spent(row, row.spend_per_point),
        ]),
      ],
      context.printer.columns,
      1,
    ),
  );
  lines.push(
    '',
    p.dim(
      'First pass: approved the first time it was judged. Spend is what the runs Clara started reported; work an agent did in its own session has none to read, so it shows -. --export writes each hand-in as a line of JSON.',
    ),
  );
  context.out(lines);
  return 0;
}

// ------------------------------------------------------------------------------------------
// board --at
// ------------------------------------------------------------------------------------------

interface PastBoard {
  at: string;
  first: string | null;
  last: string | null;
  tickets: {
    id: string;
    title: string;
    status: Status;
    assignee?: string;
    sprint?: string;
    points?: number;
  }[];
}

export async function pastBoard(context: Context, input: Input): Promise<number> {
  if (typeof input.query === 'string' && input.query !== '') {
    throw fail(
      'INVALID_INPUT',
      'A query cannot narrow the board at a past moment.',
      'Leave the query out: `clara board --at <when>` shows the whole board as it was.',
    );
  }
  const past = await value<PastBoard>(context, 'board.at', { at: input.at });
  if (context.globals.json) {
    context.json(past);
    return 0;
  }
  const p = context.printer.paint;
  const lines = [
    p.bold(`The board at ${past.at.slice(0, 16).replace('T', ' ')} UTC, replayed from the log`),
  ];
  if (past.tickets.length === 0) {
    const said =
      past.first === null
        ? 'The log is empty: nothing has happened on this board yet.'
        : Date.parse(past.at) < Date.parse(past.first)
          ? `No ticket existed yet. The log starts at ${past.first.slice(0, 16).replace('T', ' ')} UTC.`
          : 'There were no tickets on the board then. `clara board` shows the board now.';
    lines.push('', said);
    context.out(lines);
    return 0;
  }
  for (const status of STATUSES) {
    const tickets = past.tickets.filter((ticket) => ticket.status === status);
    lines.push('', `${colourStatus(p, status)} ${p.dim(`(${tickets.length})`)}`);
    lines.push(
      ...table(
        tickets.map((ticket) => [
          `  ${p.bold(ticket.id)}`,
          ticket.title,
          ticket.assignee ?? '',
          ticket.points === undefined ? '' : p.dim(plural(ticket.points, 'point')),
        ]),
        context.printer.columns,
        1,
      ),
    );
  }
  context.out(lines);
  return 0;
}
