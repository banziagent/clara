/**
 * Where the insights charts draw their bars and columns, apart from the page so every step is
 * tested without a browser. Each bar sits in a slot of the plot's width; values rise from the
 * baseline on the same round steps the sprint's charts use, so the two pages read alike.
 */
import { MARGIN, ticksOf } from '../sprint/chart.js';
import { type BandKey, type Column, stackOf } from './facts.js';

/** The surface left between two bars, and between two segments of one column. */
export const GAP = 2;
/** The rounding of a bar's top, the end its value is read from. */
export const RADIUS = 4;
/** The widest a bar is drawn, however few there are. */
const MAX_BAR = 48;

export interface Slots {
  count: number;
  ticks: number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** The width each bar has to itself, its gap included. */
  slot: number;
  /** The width of the bar drawn in it. */
  width: number;
  /** The left edge of a bar, and its middle. */
  x(index: number): number;
  centre(index: number): number;
  y(value: number): number;
}

/**
 * A plot of `count` slots. Bars take part of their slot and leave the rest as air; columns
 * fill theirs but for the gap, so a run of days reads as one shape with seams.
 */
export function slotsOf(
  count: number,
  max: number,
  width: number,
  height: number,
  kind: 'bars' | 'columns',
): Slots {
  const ticks = ticksOf(max);
  const top = MARGIN.top;
  const bottom = Math.max(top + 1, height - MARGIN.bottom);
  const left = MARGIN.left;
  const right = Math.max(left + 1, width - MARGIN.right);
  const slot = (right - left) / Math.max(1, count);
  const bar =
    kind === 'bars' ? Math.min(MAX_BAR, Math.max(1, slot * 0.6)) : Math.max(1, slot - GAP);
  const ceiling = ticks.at(-1) ?? 1;
  return {
    count,
    ticks,
    left,
    right,
    top,
    bottom,
    slot,
    width: bar,
    x: (index) => left + slot * index + (slot - bar) / 2,
    centre: (index) => left + slot * index + slot / 2,
    y: (value) => bottom - ((bottom - top) * value) / ceiling,
  };
}

/** The slot under a point across the plot, for the pointer. */
export function slotAt(slots: Slots, x: number): number {
  if (slots.count <= 1) return 0;
  const index = Math.floor((x - slots.left) / slots.slot);
  return Math.min(slots.count - 1, Math.max(0, index));
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * A bar from the baseline up to `top`, its top corners rounded and its foot square, as a path.
 * Nothing when it has no height: a zero is read from the baseline and the readout.
 */
export function barPath(x: number, top: number, width: number, bottom: number, round: boolean) {
  const height = bottom - top;
  if (height <= 0 || width <= 0) return '';
  const r = round ? Math.min(RADIUS, width / 2, height) : 0;
  const [l, t, w, b] = [tenth(x), tenth(top), tenth(width), tenth(bottom)];
  if (r === 0) return `M${l} ${b}V${t}H${tenth(l + w)}V${b}Z`;
  const rr = tenth(r);
  return `M${l} ${b}V${tenth(t + r)}A${rr} ${rr} 0 0 1 ${tenth(l + r)} ${t}H${tenth(l + w - r)}A${rr} ${rr} 0 0 1 ${tenth(l + w)} ${tenth(t + r)}V${b}Z`;
}

export interface Segment {
  key: BandKey;
  path: string;
}

/**
 * A column's bands as paths, from the bottom up. Each band that sits on another leaves the gap
 * beneath it, and only the top one is rounded. A band with nothing in it draws nothing.
 */
export function segmentsOf(column: Column, slots: Slots, index: number): Segment[] {
  const stack = stackOf(column);
  return stackPaths(
    stack.map((band) => band.to - band.from),
    slots,
    index,
  ).map(({ series, path }) => ({ key: (stack[series] as { key: BandKey }).key, path }));
}

/**
 * Any stack of values in one slot as paths, from the bottom up, each with the place of the
 * value it draws: the gap beneath each one that sits on another, the top one rounded.
 */
export function stackPaths(
  values: readonly number[],
  slots: Slots,
  index: number,
): { series: number; path: string }[] {
  let from = 0;
  const stack = values.map((value, series) => {
    const band = { series, from, to: from + Math.max(0, value) };
    from = band.to;
    return band;
  });
  const shown = stack.filter((band) => band.to > band.from);
  const top = shown.at(-1)?.series;
  return shown
    .map((band) => {
      const foot = slots.y(band.from) - (band.from > 0 ? GAP : 0);
      const path = barPath(
        slots.x(index),
        slots.y(band.to),
        slots.width,
        foot,
        band.series === top,
      );
      return { series: band.series, path };
    })
    .filter((segment) => segment.path !== '');
}

/**
 * How a date label under a slot is anchored: in the middle of its slot where there is room
 * for it, else the first starts at the plot's left and the last ends at its right.
 */
export function anchorOf(slots: Slots, place: number, of: number): 'start' | 'middle' | 'end' {
  const roomy = slots.slot >= 72;
  if (roomy || of === 1) return 'middle';
  if (place === 0) return 'start';
  if (place === of - 1) return 'end';
  return 'middle';
}

/** Where that label is drawn across. */
export function labelX(slots: Slots, index: number, anchor: 'start' | 'middle' | 'end'): number {
  if (anchor === 'start') return slots.x(index);
  if (anchor === 'end') return slots.x(index) + slots.width;
  return slots.centre(index);
}
