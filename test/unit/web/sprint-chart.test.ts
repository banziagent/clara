import { describe, expect, it } from 'vitest';
import type { Sprint } from '../../../web/client/types.js';
import {
  addDays,
  amount,
  axisDates,
  chartsOf,
  dateTicks,
  dayLabel,
  indexAt,
  linePath,
  MARGIN,
  plotOf,
  type SprintDay,
  ticksOf,
  unitOf,
} from '../../../web/views/sprint/chart.js';

function day(date: string, tickets: number, done: number, points = 0, pointsDone = 0): SprintDay {
  return { date, tickets, points, tickets_done: done, points_done: pointsDone };
}

function sprint(extra: Partial<Sprint> = {}): Sprint {
  return {
    id: 'S1',
    name: 'Take card payments',
    status: 'active',
    created: '2026-11-10T09:00:00.000Z',
    body: '',
    ...extra,
  } as Sprint;
}

describe('dates', () => {
  it('counts days in UTC, across months and years', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-11-18', 0)).toBe('2026-11-18');
  });

  it('labels a day by its day and month', () => {
    expect(dayLabel('2026-11-16')).toBe('16 Nov');
    expect(dayLabel('2027-01-02')).toBe('2 Jan');
    expect(dayLabel('not a date')).toBe('not a date');
  });

  it('runs the axis on to the planned end, and no further than the days when it is past', () => {
    const days = [day('2026-11-16', 4, 0), day('2026-11-17', 4, 1)];
    expect(axisDates(days, '2026-11-20')).toEqual([
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
      '2026-11-20',
    ]);
    expect(axisDates(days, '2026-11-17')).toEqual(['2026-11-16', '2026-11-17']);
    expect(axisDates(days, '2026-11-01')).toEqual(['2026-11-16', '2026-11-17']);
    expect(axisDates(days, undefined)).toEqual(['2026-11-16', '2026-11-17']);
    expect(axisDates([], '2026-11-20')).toEqual([]);
  });

  it('stops a far-off end at a year of days', () => {
    expect(axisDates([day('2026-01-01', 1, 0)], '2030-01-01')).toHaveLength(366);
  });
});

describe('scales', () => {
  it('picks whole, round steps that reach the highest value', () => {
    expect(ticksOf(16)).toEqual([0, 5, 10, 15, 20]);
    expect(ticksOf(4)).toEqual([0, 1, 2, 3, 4]);
    expect(ticksOf(3)).toEqual([0, 1, 2, 3]);
    expect(ticksOf(1)).toEqual([0, 1]);
    expect(ticksOf(40)).toEqual([0, 10, 20, 30, 40]);
    expect(ticksOf(120)).toEqual([0, 50, 100, 150]);
    expect(ticksOf(0)).toEqual([0, 1]);
    // 23 tops out at 25, not 30: the smallest round step that fits in five.
    expect(ticksOf(23)).toEqual([0, 5, 10, 15, 20, 25]);
    for (const max of [1, 2, 7, 13, 99, 250, 1234]) {
      const ticks = ticksOf(max);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });

  it('says a value whole, or to one decimal', () => {
    expect(amount(8)).toBe('8');
    expect(amount(8.04)).toBe('8');
    expect(amount(5.333)).toBe('5.3');
    expect(amount(0)).toBe('0');
  });

  it('maps days across and values up the plot, inside its margins', () => {
    const dates = ['2026-11-16', '2026-11-17', '2026-11-18'];
    const plot = plotOf(dates, 16, 400, 200);
    expect(plot.x(0)).toBe(MARGIN.left);
    expect(plot.x(2)).toBe(400 - MARGIN.right);
    expect(plot.y(0)).toBe(200 - MARGIN.bottom);
    expect(plot.y(20)).toBe(MARGIN.top);
    expect(plot.ticks).toEqual([0, 5, 10, 15, 20]);
  });

  it('puts one day alone in the middle, and never divides by nothing', () => {
    const plot = plotOf(['2026-11-16'], 0, 100, 100);
    expect(plot.x(0)).toBe((MARGIN.left + 100 - MARGIN.right) / 2);
    expect(Number.isFinite(plot.y(0))).toBe(true);
    const tiny = plotOf(['2026-11-16', '2026-11-17'], 4, 0, 0);
    expect(tiny.right).toBeGreaterThan(tiny.left);
    expect(tiny.bottom).toBeGreaterThan(tiny.top);
  });

  it('finds the nearest day to a point, held to the plot', () => {
    const dates = ['a', 'b', 'c', 'd', 'e'].map((_, i) => addDays('2026-11-16', i));
    const plot = plotOf(dates, 10, 400, 200);
    expect(indexAt(plot, plot.x(2))).toBe(2);
    expect(indexAt(plot, plot.x(2) + 10)).toBe(2);
    expect(indexAt(plot, plot.x(3) - 10)).toBe(3);
    expect(indexAt(plot, -50)).toBe(0);
    expect(indexAt(plot, 5000)).toBe(4);
    expect(indexAt(plotOf(['2026-11-16'], 1, 400, 200), 300)).toBe(0);
  });
});

describe('lines', () => {
  const dates = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
  const plot = plotOf(dates, 10, 336, 140);

  it('draws through the known values and stops where they stop', () => {
    const path = linePath([10, 8, undefined, undefined], plot);
    expect(path).toBe(`M${plot.x(0)} ${plot.y(10)} L${plot.x(1)} ${plot.y(8)}`);
  });

  it('draws nothing for a single point', () => {
    expect(linePath([10, undefined, undefined, undefined], plot)).toBe('');
    expect(linePath([], plot)).toBe('');
  });

  it('labels the first and last day, and as many between as fit', () => {
    expect(dateTicks(0, 800)).toEqual([]);
    expect(dateTicks(1, 800)).toEqual([0]);
    expect(dateTicks(10, 800)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const narrow = dateTicks(10, 200);
    expect(narrow[0]).toBe(0);
    expect(narrow.at(-1)).toBe(9);
    expect(narrow.length).toBeLessThan(10);
    expect(dateTicks(30, 20)).toEqual([0, 29]);
  });
});

describe('the two charts', () => {
  const days = [
    day('2026-11-16', 4, 0, 16, 0),
    day('2026-11-17', 4, 1, 16, 3),
    day('2026-11-18', 5, 2, 18, 8),
  ];

  it('counts points when the sprint has any, tickets otherwise', () => {
    expect(unitOf(days)).toBe('points');
    expect(unitOf([day('2026-11-16', 4, 1)])).toBe('tickets');
    expect(unitOf([])).toBe('tickets');
  });

  it('shows what is left against an ideal line from the commitment to nothing on the last day', () => {
    const charts = chartsOf(
      sprint({ end: '2026-11-20', commitment: { tickets: ['A', 'B', 'C', 'D'], points: 16 } }),
      days,
      'points',
    );
    expect(charts.dates).toHaveLength(5);
    expect(charts.last).toBe(2);
    const [left, ideal] = charts.burndown;
    expect(left?.values).toEqual([16, 13, 10, undefined, undefined]);
    expect(ideal?.reference).toBe(true);
    expect(ideal?.values).toEqual([16, 12, 8, 4, 0]);
  });

  it('starts the ideal line from the first day when nothing was committed', () => {
    const charts = chartsOf(sprint({ end: '2026-11-18' }), days, 'tickets');
    expect(charts.burndown[1]?.values).toEqual([4, 2, 0]);
  });

  it('commits in tickets when counting tickets', () => {
    const charts = chartsOf(
      sprint({ end: '2026-11-18', commitment: { tickets: ['A', 'B'], points: 16 } }),
      days,
      'tickets',
    );
    expect(charts.burndown[1]?.values).toEqual([2, 1, 0]);
  });

  it('draws no ideal line without a planned end inside the axis', () => {
    expect(chartsOf(sprint(), days, 'points').burndown).toHaveLength(1);
    expect(chartsOf(sprint({ end: '2026-11-16' }), days, 'points').burndown).toHaveLength(1);
    expect(chartsOf(sprint({ end: '2026-11-01' }), days, 'points').burndown).toHaveLength(1);
  });

  it('shows scope and done, so work added shows as scope rising', () => {
    const charts = chartsOf(sprint({ end: '2026-11-18' }), days, 'points');
    const [done, scope] = charts.burnup;
    expect(done?.values).toEqual([0, 3, 8]);
    expect(scope?.values).toEqual([16, 16, 18]);
    expect(scope?.reference).toBe(true);
    expect(charts.max).toBe(18);
  });

  it('has nothing to show for a sprint with no days', () => {
    const charts = chartsOf(sprint({ status: 'planned', end: '2026-12-11' }), [], 'tickets');
    expect(charts.dates).toEqual([]);
    expect(charts.last).toBe(-1);
    expect(charts.burndown).toHaveLength(1);
    expect(charts.max).toBe(1);
  });
});
