/**
 * What the charts on the Insights page share: the size the page gives each plot, picking a
 * slot by pointer or key, and the two axes.
 */
import { useLayoutEffect, useState } from 'preact/hooks';
import { dateTicks, dayLabel } from '../sprint/chart.js';
import { anchorOf, labelX, type Slots, slotAt } from './chart.js';

/** Measures the SVG it is given as the page lays it out, so nothing is drawn stretched. */
export function useSize(box: { current: SVGSVGElement | null }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const svg = box.current;
    if (svg === null) return;
    const measure = () => {
      const { width, height } = svg.getBoundingClientRect();
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [box]);
  return size;
}

/**
 * Picking a slot with the pointer, or with the arrow keys once the chart has focus; Escape
 * and leaving go back to the latest. Shared by every chart on the page.
 */
export function usePick(count: number, box: { current: SVGSVGElement | null }, slots: Slots) {
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const last = Math.max(0, count - 1);
  const at = picked === undefined ? last : Math.min(picked, last);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && picked !== undefined) {
      event.stopPropagation();
      setPicked(undefined);
      return;
    }
    const step: Record<string, number | undefined> = {
      ArrowLeft: Math.max(0, at - 1),
      ArrowRight: Math.min(last, at + 1),
      Home: 0,
      End: last,
    };
    const next = step[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPicked(next);
  };
  const onPointer = (event: PointerEvent) => {
    const svg = box.current;
    if (svg === null) return;
    setPicked(slotAt(slots, event.clientX - svg.getBoundingClientRect().left));
  };
  return {
    at,
    picked,
    handlers: {
      onKeyDown,
      onPointerMove: onPointer,
      onPointerDown: onPointer,
      onPointerLeave: () => setPicked(undefined),
      onBlur: () => setPicked(undefined),
    },
  };
}

/** The value axis: a hairline at each round step, its number at the left. */
export function ValueAxis({
  slots,
  format = String,
}: {
  slots: Slots;
  format?: (tick: number) => string;
}) {
  return (
    <>
      {slots.ticks.map((tick) => (
        <g key={tick}>
          <line
            class="chart-grid"
            x1={slots.left}
            x2={slots.right}
            y1={slots.y(tick)}
            y2={slots.y(tick)}
          />
          <text
            class="chart-tick"
            x={slots.left - 8}
            y={slots.y(tick)}
            text-anchor="end"
            dominant-baseline="middle"
          >
            {format(tick)}
          </text>
        </g>
      ))}
    </>
  );
}

/** The dates under the slots, as many as fit. */
export function DateAxis({
  slots,
  dates,
  width,
}: {
  slots: Slots;
  dates: string[];
  width: number;
}) {
  return (
    <>
      {dateTicks(dates.length, width).map((index, place, all) => {
        const anchor = anchorOf(slots, place, all.length);
        return (
          <text
            key={index}
            class="chart-tick"
            x={labelX(slots, index, anchor)}
            y={slots.bottom + 18}
            text-anchor={anchor}
          >
            {dayLabel(dates[index] ?? '')}
          </text>
        );
      })}
    </>
  );
}
