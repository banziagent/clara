/**
 * The insights view's numbers (SPEC D7, D11), apart from the page so every one is tested
 * without a browser: the headline figures of a window of days, the weeks' throughput as bars,
 * the cumulative flow as stacked columns, the forecast as sentences and the agents' scorecard
 * as rows. All of it is arithmetic the library already did over the log; this only shapes it.
 */
import type { FlowDay, FlowReport, Spread } from '../../../library/insights/flow.js';
import type { Forecast } from '../../../library/insights/forecast.js';
import type { ScorecardRow } from '../../../library/insights/scorecard.js';
import type {
  ChatRow,
  SprintScope,
  TokenReport,
  WorkReport,
} from '../../../library/insights/work.js';
import { actorName, plural, tokenAmount } from '../../lib/format.js';
import { addDays, dayLabel } from '../sprint/chart.js';

export type {
  ChatRow,
  FlowDay,
  FlowReport,
  Forecast,
  ScorecardRow,
  Spread,
  SprintScope,
  WorkReport,
};

/** What `insights.forecast` answers: the work it counted, and when it is likely done. */
export interface ForecastReading {
  /** The work, as a sentence names it: "sprint S1, Checkout". */
  scope: string;
  sprint?: string;
  left: string[];
  forecast: Forecast;
}

/** What `insights.scorecard` answers, without the hand-ins the view does not show. */
export interface ScorecardReading {
  since?: string;
  rows: ScorecardRow[];
}

/** The days a window covers, as the switch above the page says them: "22 Oct to 18 Nov". */
export function spanWord(report: Pick<FlowReport, 'from' | 'to'>, today: string): string {
  const year = (date: string) =>
    date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return `${dayLabel(report.from)}${year(report.from)} to ${dayLabel(report.to)}${year(report.to)}`;
}

/** The windows the view offers, in days; the second is `clara stats`'s own. */
export const WINDOWS = [14, 28, 90] as const;
export const DEFAULT_WINDOW = 28;

/** The window a link asks for, or the default when it names one the view does not offer. */
export function windowOf(param: string | undefined): number {
  const days = Number(param);
  return (WINDOWS as readonly number[]).includes(days) ? days : DEFAULT_WINDOW;
}

/**
 * A duration in days as a reader says it: "about an hour or less", "under an hour", "5 hours",
 * "1 day", "2.5 days". Days are kept to a tenth, so a nought is anything up to about an hour.
 * A time in review or blocked is nought too for a ticket that never went there, so those say
 * `nought` as "little or none" (`WAIT_NOUGHT`) rather than claim an hour no ticket spent.
 */
export function daysWord(days: number | null, nought = 'about an hour or less'): string {
  if (days === null) return '–';
  if (days === 0) return nought;
  if (days < 1) {
    const hours = Math.round(days * 24);
    return hours < 1 ? 'under an hour' : plural(hours, 'hour');
  }
  return days === 1 ? '1 day' : `${days} days`;
}

/** One figure in the row of headline numbers. */
export interface Figure {
  key: string;
  label: string;
  value: string;
  note: string;
}

/**
 * The note under a time: how far the slower tickets went, and how many it was taken from. One
 * ticket has no spread to speak of, and a cycle time leaves out work never moved to in progress.
 */
/** How a nought reads for a time in review or blocked, which most tickets never spend. */
export const WAIT_NOUGHT = 'little or none';

function spreadNote(spread: Spread, done: number, nought?: string): string {
  if (spread.count === 0) {
    return done === 0 ? 'Nothing done in the window.' : 'Nothing done went through in progress.';
  }
  if (spread.count === 1) return 'From 1 ticket';
  const time = daysWord(spread.p85, nought);
  const within = spread.p85 === 0 || time === 'under an hour' ? time : `within ${time}`;
  return `85% ${within}, of ${spread.count} tickets`;
}

/** The headline figures of a window: what was done, how long it took, what is open now. */
export function figuresOf(report: FlowReport): Figure[] {
  const points = report.points_done > 0 ? `, ${plural(report.points_done, 'point')}` : '';
  return [
    {
      key: 'done',
      label: 'Done',
      value: String(report.done),
      note: `${report.per_week} a week${points}`,
    },
    {
      key: 'cycle',
      label: 'Cycle time, median',
      value: daysWord(report.cycle_time.p50),
      note: spreadNote(report.cycle_time, report.done),
    },
    {
      key: 'lead',
      label: 'Lead time, median',
      value: daysWord(report.lead_time.p50),
      note: spreadNote(report.lead_time, report.done),
    },
    {
      key: 'review',
      label: 'In review, median',
      value: daysWord(report.review_time.p50, WAIT_NOUGHT),
      note: spreadNote(report.review_time, report.done, WAIT_NOUGHT),
    },
    {
      key: 'blocked',
      label: 'Blocked, median',
      value: daysWord(report.blocked_time.p50, WAIT_NOUGHT),
      note: spreadNote(report.blocked_time, report.done, WAIT_NOUGHT),
    },
    {
      key: 'wip',
      label: 'In progress now',
      value: String(report.wip),
      note: 'In progress, blocked or in review',
    },
  ];
}

// -----------------------------------------------------------------------------------------
// Throughput
// -----------------------------------------------------------------------------------------

export type Unit = 'tickets' | 'points';

/** Points once any finished ticket had them, as teams that estimate count by them. */
export function unitOf(report: FlowReport): Unit {
  return report.weeks.some((week) => week.points > 0) ? 'points' : 'tickets';
}

/** What a bar's value is, after its number: "tickets done", "point done". */
export function barWord(bar: Bar, unit: Unit): string {
  const word = unit === 'points' ? 'point' : 'ticket';
  return `${bar.value === 1 ? word : `${word}s`} done`;
}

export interface Bar {
  /** The Monday that starts the week. */
  week: string;
  /** "Week of 16 Nov", and which of its days count when the window cuts it: ", so far". */
  label: string;
  value: number;
  /** The window holds only part of the week, so its bar is not the week's whole. */
  partial: boolean;
}

/**
 * Each week's done, in the unit chosen. The window cuts the first week unless it starts on a
 * Monday, and the last unless it ends on a Sunday; those two say which days they count.
 */
export function barsOf(report: FlowReport, unit: Unit): Bar[] {
  return report.weeks.map((week) => {
    const early = week.week < report.from;
    const late = addDays(week.week, 6) > report.to;
    const part =
      early && late
        ? `, ${dayLabel(report.from)} to ${dayLabel(report.to)}`
        : early
          ? `, from ${dayLabel(report.from)}`
          : late
            ? ', so far'
            : '';
    return {
      week: week.week,
      label: `Week of ${dayLabel(week.week)}${part}`,
      value: unit === 'points' ? week.points : week.done,
      partial: early || late,
    };
  });
}

// -----------------------------------------------------------------------------------------
// Cumulative flow
// -----------------------------------------------------------------------------------------

/** The bands of the cumulative flow, from the bottom up: work further along sits lower. */
export const BANDS = [
  { key: 'done', label: 'Done', statuses: ['done'] },
  { key: 'review', label: 'In review', statuses: ['in_review'] },
  { key: 'progress', label: 'In progress', statuses: ['in_progress', 'blocked'] },
  { key: 'todo', label: 'To do', statuses: ['todo'] },
] as const;

export type BandKey = (typeof BANDS)[number]['key'];

/** The most columns drawn; a longer window is drawn a column a week, at each week's end. */
export const MAX_COLUMNS = 35;

export interface Column {
  date: string;
  /** Each band's count, by key. */
  counts: Record<BandKey, number>;
  total: number;
}

/**
 * The tickets in each band at the end of each day, a column a day; a column a week, each at
 * its last day, once the window has more days than fit. The backlog is left out: work arrives
 * on the chart when it is ready to be done.
 */
export function columnsOf(flow: readonly FlowDay[]): Column[] {
  const days =
    flow.length <= MAX_COLUMNS
      ? flow
      : flow.filter((day, index) => index === flow.length - 1 || isSunday(day.date));
  return days.map((day) => {
    const counts = Object.fromEntries(
      BANDS.map((band) => [band.key, band.statuses.reduce((sum, status) => sum + day[status], 0)]),
    ) as Record<BandKey, number>;
    const total = BANDS.reduce((sum, band) => sum + counts[band.key], 0);
    return { date: day.date, counts, total };
  });
}

function isSunday(date: string): boolean {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay() === 0;
}

/** Where each band of a column starts and ends, counted from zero at the bottom. */
export function stackOf(column: Column): { key: BandKey; from: number; to: number }[] {
  let from = 0;
  return BANDS.map((band) => {
    const to = from + column.counts[band.key];
    const segment = { key: band.key, from, to };
    from = to;
    return segment;
  });
}

// -----------------------------------------------------------------------------------------
// Forecast
// -----------------------------------------------------------------------------------------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Thu 26 Nov", as the forecast's dates read; the year when it is not this one. */
export function dateWord(date: string, today: string): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return `${WEEKDAYS[day.getUTCDay()]} ${dayLabel(date)}${year}`;
}

/** "today", "tomorrow", "in 12 days". */
export function inDays(days: number): string {
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

export interface Odds {
  chance: number;
  /** The date, or why there is none. */
  when: string;
  /** How far off, beside the date. */
  note: string;
}

/** The dates by which half, four in five and nineteen in twenty of the futures finished. */
export function oddsOf(forecast: Forecast, today: string): Odds[] {
  if ('cannot' in forecast) return [];
  return ([50, 80, 95] as const).map((chance) => {
    const point = forecast[`p${chance}`];
    if (point.days === null || point.date === null) {
      return { chance, when: 'Not within ten years', note: 'too few futures finished' };
    }
    return { chance, when: dateWord(point.date, today), note: inDays(point.days) };
  });
}

/** The chance of finishing by the sprint's end, when the forecast was asked about one. */
export function byWord(forecast: Forecast, today: string): string | undefined {
  if ('cannot' in forecast || forecast.by === undefined) return undefined;
  const percent = Math.round(forecast.by.chance * 100);
  return `Finishing by the sprint’s end, ${dateWord(forecast.by.date, today)}: ${percent}% likely.`;
}

/**
 * What to do when there is no forecast: give the work tickets when it has none left, else look
 * further back while a longer window is offered, else finish something. On a board that
 * cannot be changed (`changes` false) only the looking back is the reader's to do, so the
 * rest says what would start the forecast instead.
 */
export function forecastHint(forecast: Forecast, days: number, changes = true): string {
  if (forecast.remaining === 0) {
    return changes
      ? 'Add tickets to the work and the forecast starts.'
      : 'The forecast starts once the work has tickets.';
  }
  const longest = WINDOWS[WINDOWS.length - 1] as number;
  if (days < longest) {
    return changes
      ? `Look further back with ${longest} days, or finish a ticket.`
      : `Look further back with ${longest} days.`;
  }
  return changes
    ? 'Finish a ticket and the forecast starts from it.'
    : 'The forecast starts once a ticket is finished.';
}

/** Where the forecast's numbers come from, so a reader can trust or doubt them. */
/** Fewer tickets done than this and a forecast is a guess, and says so. */
export const FEW_DONE = 3;

/** "From one ticket done this is a rough guess…", while the history is that thin. */
export function roughWord(forecast: Forecast): string | undefined {
  if ('cannot' in forecast || forecast.done_in_history >= FEW_DONE) return undefined;
  return `With ${plural(forecast.done_in_history, 'ticket')} done, this is a rough guess. It firms up after a few days of work.`;
}

/** The days a chart has anything on: one alone draws a single column, not a trend. */
export function daysWithWork(columns: readonly Column[]): number {
  return columns.filter((column) => column.total > 0).length;
}

/** Said under a chart that has one day on it so far. */
export const FEW_DAYS = 'One day of work so far. The chart shows a trend after a few days.';

export function basisOf(forecast: Forecast): string {
  const history = `${plural(forecast.done_in_history, 'ticket')} done in the last ${plural(forecast.history_days, 'day')}`;
  if ('cannot' in forecast) return `From the ${history}.`;
  return `From the ${history}, over ${forecast.trials.toLocaleString('en-GB')} simulated futures with seed ${forecast.seed}. The same log, seed and day give the same dates.`;
}

// -----------------------------------------------------------------------------------------
// Agents
// -----------------------------------------------------------------------------------------

/** "100% (3 of 3)", or a dash before anything was judged. */
export function firstPassWord(row: ScorecardRow): string {
  if (row.first_pass_rate === null) return '–';
  return `${Math.round(row.first_pass_rate * 100)}% (${row.first_pass} of ${row.judged})`;
}

/**
 * Dollars to the cent, or a dash. Without a run Clara started there is no spend to read, which
 * is not the same as none, so a row with no runs shows a dash however its sums came out.
 */
export function spentWord(row: ScorecardRow, value: number | null): string {
  if (row.runs === 0 || value === null) return '–';
  return `$${value.toFixed(2)}`;
}

/** Hours from the claim to the approved hand-in, or a dash before any was approved. */
export function hoursWord(hours: number | null): string {
  if (hours === null) return '–';
  if (hours < 1) return 'under an hour';
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** A row's agent and model, as the table names them. */
export function agentWords(row: ScorecardRow): { agent: string; model: string } {
  return { agent: actorName(row.agent), model: row.model ?? 'own session' };
}

// -----------------------------------------------------------------------------------------
// How the work went
// -----------------------------------------------------------------------------------------

/** The statuses work passes through on its way to done, as the retro names them. */
export const WAY_WORDS = {
  todo: 'To do',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'In review',
} as const;

/** A time the retro measured in hours: hours up to two days, then days to one decimal. */
export function tookWord(hours: number | null): string {
  if (hours === null) return '–';
  // Hours are kept to a tenth, so a nought is a few minutes: under an hour, as any time below one.
  if (hours < 1) return 'under an hour';
  if (hours < 48) return plural(Math.round(hours), 'hour');
  return `${Math.round(hours / 2.4) / 10} days`;
}

/** A share as a whole percentage, or a dash when there was nothing to take it from. */
export function percentWord(rate: number | null): string {
  return rate === null ? '–' : `${Math.round(rate * 100)}%`;
}

/**
 * The headline figures of the retro: how much finished work was sent back, then, once any
 * ticket done has them, how long the work waited for a person and the tokens a ticket took.
 * How long the work waited in review or blocked is in the table of statuses under it.
 */
export function workFiguresOf(report: WorkReport): Figure[] {
  const { rework, waiting, tokens } = report;
  const figures: Figure[] = [
    {
      key: 'sent_back',
      label: 'Sent back',
      value: percentWord(rework.rate),
      note:
        rework.done === 0
          ? 'Nothing done in the window.'
          : rework.sent_back === 0
            ? `None of ${plural(rework.done, 'ticket')} done`
            : `${rework.sent_back} of ${rework.done} done, ${plural(rework.rounds, 'time')} in all`,
    },
  ];
  if (waiting.count > 0) {
    figures.push({
      key: 'waiting',
      label: 'Waiting for a person',
      value: tookWord(waiting.p50),
      note: `Median of ${plural(waiting.count, 'ticket')}: in review, blocked, or a chat waiting`,
    });
  }
  if (tokens.per_ticket.count > 0 && tokens.per_ticket.p50 !== null) {
    figures.push({
      key: 'tokens',
      label: 'Tokens per ticket',
      value: tokenAmount(tokens.per_ticket.p50),
      note: `Median of ${plural(tokens.per_ticket.count, 'ticket')} that reported them`,
    });
  }
  return figures;
}

/** How far a closed sprint moved from what it started with: "10 to 13 points, 3 more". */
export function scopeWord(sprint: SprintScope): string {
  const moved = sprint.at_close - sprint.committed;
  const change = moved === 0 ? 'unchanged' : moved > 0 ? `${moved} more` : `${-moved} fewer`;
  return `${sprint.committed} to ${plural(sprint.at_close, 'point')}, ${change}`;
}

/** A chat row's model and effort as the table names them. */
export function chatWords(row: ChatRow): { model: string; effort: string } {
  return { model: row.model ?? 'no model given', effort: row.effort ?? 'default effort' };
}

/** "100% (3 of 3)" for chats, or a dash before any of their work was judged. */
export function chatPassWord(row: ChatRow): string {
  if (row.first_pass_rate === null) return '–';
  return `${percentWord(row.first_pass_rate)} (${row.first_pass} of ${row.judged})`;
}

// -----------------------------------------------------------------------------------------
// Tokens (D-176)
// -----------------------------------------------------------------------------------------

/** The most series a chart colours; a sixth model and on fold into Other, in the fifth colour. */
export const SERIES = 5;

export interface TokenColumn {
  /** The Monday the week starts on. */
  date: string;
  /** Each series' tokens that week, in the order `series` names them. */
  values: number[];
  total: number;
}

/**
 * The weeks of the token report as stacked columns: a series for each model, most tokens
 * first, and past five the rest together as Other.
 */
export function tokenColumnsOf(tokens: TokenReport): { series: string[]; columns: TokenColumn[] } {
  const models = tokens.models.map((row) => row.model);
  const folds = models.length > SERIES;
  const named = folds ? models.slice(0, SERIES - 1) : models;
  const series = folds ? [...named, 'Other'] : named;
  const columns = tokens.weeks.map((week) => {
    const values = named.map((model) => week.models[model] ?? 0);
    if (folds) {
      const rest = Object.entries(week.models)
        .filter(([model]) => !named.includes(model))
        .reduce((sum, [, value]) => sum + value, 0);
      values.push(rest);
    }
    return { date: week.week, values, total: week.total };
  });
  return { series, columns };
}
