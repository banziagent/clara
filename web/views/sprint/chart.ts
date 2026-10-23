/**
 * A sprint's burndown and burnup as numbers and paths, apart from the page so that every step
 * is tested without a browser. The view measures its box and draws what this returns.
 *
 * The x axis runs from the sprint's first day to its planned end, or to its last day if that
 * is later, so a sprint half run shows the half still to come. The burndown is what is left
 * (in the sprint, not done) against an ideal straight line from the commitment to nothing on
 * the last planned day. The burnup is the scope and what is done, so work added mid-sprint
 * shows as the scope rising instead of hiding inside a flat "left".
 */
import type { SprintDay } from '../../../library/insights/burndown.js';
import type { Sprint } from '../../client/types.js';

export type { SprintDay };

export type Unit = 'points' | 'tickets';

/** The most days an axis spans, as the burndown reports (`MAX_SPRINT_DAYS`). */
const MAX_DAYS = 366;
const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Points when the sprint has any, as teams that estimate plan by them; tickets otherwise. */
export function unitOf(days: readonly SprintDay[]): Unit {
  return days.some((day) => day.points > 0) ? 'points' : 'tickets';
}

export function scopeOf(day: SprintDay, unit: Unit): number {
  return unit === 'points' ? day.points : day.tickets;
}

export function doneOf(day: SprintDay, unit: Unit): number {
  return unit === 'points' ? day.points_done : day.tickets_done;
}

/** A `YYYY-MM-DD` date some days later, counted in UTC as the burndown counts. */
export function addDays(date: string, count: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + count * DAY).toISOString().slice(0, 10);
}

/** "16 Nov": the year is in the sprint's dates above the chart. */
export function dayLabel(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  return `${Number(match[2])} ${MONTHS[Number(match[1]) - 1]}`;
}

/** The dates the axis spans: the sprint's days, then on to its planned end. */
export function axisDates(days: readonly SprintDay[], end: string | undefined): string[] {
  const dates = days.map((day) => day.date);
  const last = dates.at(-1);
  if (last === undefined || end === undefined || end <= last) return dates;
  let next = addDays(last, 1);
  while (next <= end && dates.length < MAX_DAYS) {
    dates.push(next);
    next = addDays(next, 1);
  }
  return dates;
}

/**
 * Whole, round steps from zero to at least `max`: 1, 2 or 5 times a power of ten, the smallest
 * that needs five steps or fewer, so the top line sits close above the highest value.
 */
export function ticksOf(max: number): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? power);
  const ticks: number[] = [];
  for (let value = 0; value < max + step; value += step) ticks.push(value);
  return ticks;
}

/** A number for a reader: whole, or to one decimal where the ideal line falls between. */
export function amount(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Room around the plot for the axis labels, in the SVG's own pixels. */
export const MARGIN = { top: 12, right: 12, bottom: 28, left: 36 } as const;

export interface Plot {
  dates: string[];
  ticks: number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  x(index: number): number;
  y(value: number): number;
}

export function plotOf(dates: string[], max: number, width: number, height: number): Plot {
  const ticks = ticksOf(max);
  const top = MARGIN.top;
  const bottom = Math.max(top + 1, height - MARGIN.bottom);
  const left = MARGIN.left;
  const right = Math.max(left + 1, width - MARGIN.right);
  const span = Math.max(1, dates.length - 1);
  const ceiling = ticks.at(-1) ?? 1;
  return {
    dates,
    ticks,
    left,
    right,
    top,
    bottom,
    // One day alone sits in the middle rather than on the y axis.
    x: (index) =>
      dates.length === 1 ? (left + right) / 2 : left + ((right - left) * index) / span,
    y: (value) => bottom - ((bottom - top) * value) / ceiling,
  };
}

/** The day nearest a point across the plot, for the crosshair. */
export function indexAt(plot: Plot, x: number): number {
  if (plot.dates.length <= 1) return 0;
  const span = plot.dates.length - 1;
  const index = Math.round(((x - plot.left) / (plot.right - plot.left)) * span);
  return Math.min(span, Math.max(0, index));
}

/**
 * A line through the values given, one per date, from the first to the last that is known.
 * Values are numbers up to where the series stops: what is left stops today, the ideal line
 * stops on the last planned day. One point alone draws no line; the view puts a dot there.
 */
export function linePath(values: readonly (number | undefined)[], plot: Plot): string {
  const parts: string[] = [];
  values.forEach((value, index) => {
    if (value === undefined) return;
    const x = Math.round(plot.x(index) * 10) / 10;
    const y = Math.round(plot.y(value) * 10) / 10;
    parts.push(`${parts.length === 0 ? 'M' : 'L'}${x} ${y}`);
  });
  return parts.length < 2 ? '' : parts.join(' ');
}

/** Labels along the bottom: the first and last day always, and evenly between as room allows. */
export function dateTicks(count: number, width: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const room = Math.max(2, Math.floor((width - MARGIN.left - MARGIN.right) / 72) + 1);
  const shown = Math.min(count, room);
  const ticks = new Set<number>();
  for (let k = 0; k < shown; k++) ticks.add(Math.round((k * (count - 1)) / (shown - 1)));
  return [...ticks].sort((a, b) => a - b);
}

export interface Series {
  key: string;
  /** What a value is, after it: "10 left", "18 in scope". */
  label: string;
  /** One per date of the axis; `undefined` where the series has no value. */
  values: (number | undefined)[];
  /** Drawn quiet and dashed: a line to read against, not the work itself. */
  reference: boolean;
}

export interface Charts {
  unit: Unit;
  dates: string[];
  /** The last date with a value: today while the sprint runs. */
  last: number;
  burndown: Series[];
  burnup: Series[];
  /** The highest value either chart draws, so the two share a scale. */
  max: number;
}

/** What the ideal line starts from: what was committed, or the first day's scope. */
function startOf(sprint: Sprint, first: SprintDay, unit: Unit): number {
  const commitment = sprint.commitment;
  if (commitment === undefined) return scopeOf(first, unit) - doneOf(first, unit);
  return unit === 'points' ? commitment.points : commitment.tickets.length;
}

export function chartsOf(sprint: Sprint, days: readonly SprintDay[], unit: Unit): Charts {
  const dates = axisDates(days, sprint.end);
  const pad = (values: number[]): (number | undefined)[] => dates.map((_, index) => values[index]);
  const left = pad(days.map((day) => scopeOf(day, unit) - doneOf(day, unit)));
  const scope = pad(days.map((day) => scopeOf(day, unit)));
  const done = pad(days.map((day) => doneOf(day, unit)));

  const burndown: Series[] = [{ key: 'left', label: 'left', values: left, reference: false }];
  const first = days[0];
  const end = sprint.end === undefined ? -1 : dates.indexOf(sprint.end);
  if (first !== undefined && end > 0) {
    const start = startOf(sprint, first, unit);
    const ideal = dates.map((_, index) =>
      index > end ? undefined : Math.max(0, start * (1 - index / end)),
    );
    burndown.push({ key: 'ideal', label: 'ideal', values: ideal, reference: true });
  }
  const burnup: Series[] = [
    { key: 'done', label: 'done', values: done, reference: false },
    { key: 'scope', label: 'in scope', values: scope, reference: true },
  ];
  const max = Math.max(
    1,
    ...[...burndown, ...burnup].flatMap((series) =>
      series.values.filter((value): value is number => value !== undefined),
    ),
  );
  return { unit, dates, last: days.length - 1, burndown, burnup, max };
}
