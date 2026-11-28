/** The insights view's numbers and where its charts draw them (SPEC D7, D11). */
import { describe, expect, it } from 'vitest';
import {
  anchorOf,
  barPath,
  GAP,
  labelX,
  RADIUS,
  segmentsOf,
  slotAt,
  slotsOf,
} from '../../../web/views/insights/chart.js';
import {
  agentWords,
  barsOf,
  barWord,
  basisOf,
  byWord,
  type Column,
  chatPassWord,
  chatWords,
  columnsOf,
  dateWord,
  daysWithWork,
  daysWord,
  type FlowDay,
  type FlowReport,
  type Forecast,
  figuresOf,
  firstPassWord,
  forecastHint,
  hoursWord,
  inDays,
  MAX_COLUMNS,
  oddsOf,
  percentWord,
  roughWord,
  type ScorecardRow,
  type Spread,
  scopeWord,
  spanWord,
  spentWord,
  stackOf,
  tokenColumnsOf,
  tookWord,
  unitOf,
  type WorkReport,
  windowOf,
  workFiguresOf,
} from '../../../web/views/insights/facts.js';
import { addDays } from '../../../web/views/sprint/chart.js';

const NONE: Spread = { count: 0, p50: null, p85: null, p95: null };

function report(extra: Partial<FlowReport> = {}): FlowReport {
  return {
    from: '2026-10-22',
    to: '2026-11-18',
    days: 28,
    done: 0,
    points_done: 0,
    per_week: 0,
    weeks: [],
    cycle_time: NONE,
    lead_time: NONE,
    review_time: NONE,
    blocked_time: NONE,
    wip: 0,
    flow: [],
    velocity: [],
    ...extra,
  };
}

function day(date: string, counts: Partial<Omit<FlowDay, 'date'>> = {}): FlowDay {
  return {
    date,
    backlog: 0,
    todo: 0,
    in_progress: 0,
    blocked: 0,
    in_review: 0,
    done: 0,
    ...counts,
  };
}

function row(extra: Partial<ScorecardRow> = {}): ScorecardRow {
  return {
    agent: 'agent:claude',
    model: 'claude-sonnet-5-5',
    handed_in: 4,
    finished: 3,
    judged: 4,
    first_pass: 3,
    first_pass_rate: 0.75,
    avg_hours: 2.5,
    runs: 5,
    spend_usd: 4.2,
    avg_spend_usd: 1.4,
    spend_per_point: 0.35,
    ...extra,
  };
}

const FORECAST: Forecast = {
  remaining: 6,
  history_days: 28,
  done_in_history: 11,
  trials: 10_000,
  seed: 1,
  p50: { days: 7, date: '2026-11-25' },
  p80: { days: 12, date: '2026-11-30' },
  p95: { days: null, date: null },
  by: { date: '2026-11-27', chance: 0.63 },
};

describe('the window', () => {
  it('takes the days a link names when the view offers them, else 28', () => {
    expect(windowOf('90')).toBe(90);
    expect(windowOf('14')).toBe(14);
    expect(windowOf(undefined)).toBe(28);
    expect(windowOf('7')).toBe(28);
    expect(windowOf('ninety')).toBe(28);
  });

  it('names the days it covers, with the year only when it is not this one', () => {
    expect(spanWord({ from: '2026-10-22', to: '2026-11-18' }, '2026-11-18')).toBe(
      '22 Oct to 18 Nov',
    );
    expect(spanWord({ from: '2025-12-20', to: '2026-01-02' }, '2026-01-02')).toBe(
      '20 Dec 2025 to 2 Jan',
    );
  });
});

describe('the figures', () => {
  it('says a time in hours under a day and in days from one', () => {
    expect(daysWord(null)).toBe('–');
    expect(daysWord(0)).toBe('about an hour or less');
    expect(daysWord(0, 'little or none')).toBe('little or none');
    expect(daysWord(0.01)).toBe('under an hour');
    expect(daysWord(1 / 24)).toBe('1 hour');
    expect(daysWord(0.25)).toBe('6 hours');
    expect(daysWord(1)).toBe('1 day');
    expect(daysWord(2.5)).toBe('2.5 days');
  });

  it('gives what was done, the median times with their 85th percentile, and the work open', () => {
    const figures = figuresOf(
      report({
        done: 9,
        points_done: 21,
        per_week: 2.3,
        // A cycle starts at in progress; work moved straight to done has none to count.
        cycle_time: NONE,
        lead_time: { count: 9, p50: 1.5, p85: 4, p95: 6 },
        review_time: { count: 9, p50: 0.01, p85: 0.02, p95: 0.5 },
        blocked_time: { count: 9, p50: 0, p85: 0, p95: 1 },
        wip: 4,
      }),
    );
    expect(figures.map((figure) => [figure.label, figure.value, figure.note])).toEqual([
      ['Done', '9', '2.3 a week, 21 points'],
      ['Cycle time, median', '–', 'Nothing done went through in progress.'],
      ['Lead time, median', '1.5 days', '85% within 4 days, of 9 tickets'],
      ['In review, median', 'under an hour', '85% under an hour, of 9 tickets'],
      // Most tickets are never blocked: a nought there is little or none, not an hour.
      ['Blocked, median', 'little or none', '85% little or none, of 9 tickets'],
      ['In progress now', '4', 'In progress, blocked or in review'],
    ]);
    // Nothing done at all says so, rather than blaming the work's path.
    expect(figuresOf(report())[1]?.note).toBe('Nothing done in the window.');
    // One ticket has no spread to tell.
    const one = figuresOf(report({ done: 1, lead_time: { count: 1, p50: 3, p85: 3, p95: 3 } }));
    expect(one[2]?.note).toBe('From 1 ticket');
    // No points, no word of them.
    expect(figuresOf(report({ done: 2, per_week: 0.5 }))[0]?.note).toBe('0.5 a week');
  });
});

describe('done each week', () => {
  const weeks = [
    { week: '2026-10-19', done: 1, points: 0 },
    { week: '2026-10-26', done: 3, points: 5 },
    { week: '2026-11-16', done: 1, points: 1 },
  ];

  it('counts in points once any finished ticket had them, else in tickets', () => {
    expect(unitOf(report({ weeks }))).toBe('points');
    expect(unitOf(report({ weeks: weeks.map((week) => ({ ...week, points: 0 })) }))).toBe(
      'tickets',
    );
    expect(unitOf(report())).toBe('tickets');
  });

  it('draws a bar a week, saying which days count of a week the window cuts', () => {
    expect(barsOf(report({ weeks }), 'points')).toEqual([
      // The window starts on Thursday 22 Oct, into the week of 19 Oct.
      { week: '2026-10-19', label: 'Week of 19 Oct, from 22 Oct', value: 0, partial: true },
      { week: '2026-10-26', label: 'Week of 26 Oct', value: 5, partial: false },
      // It ends on Wednesday 18 Nov, so the week of 16 Nov is still going.
      { week: '2026-11-16', label: 'Week of 16 Nov, so far', value: 1, partial: true },
    ]);
    const whole = barsOf(report({ weeks, from: '2026-10-19', to: '2026-11-22' }), 'tickets');
    expect(whole.map((bar) => [bar.label, bar.value, bar.partial])).toEqual([
      ['Week of 19 Oct', 1, false],
      ['Week of 26 Oct', 3, false],
      ['Week of 16 Nov', 1, false],
    ]);
    const inside = barsOf(
      report({ weeks: [{ week: '2026-11-16', done: 2, points: 0 }], from: '2026-11-17' }),
      'tickets',
    );
    expect(inside[0]?.label).toBe('Week of 16 Nov, 17 Nov to 18 Nov');
  });

  it('says what a bar counts after its number', () => {
    const bar = { week: '2026-11-16', label: 'Week of 16 Nov', value: 1, partial: true };
    expect(barWord(bar, 'tickets')).toBe('ticket done');
    expect(barWord({ ...bar, value: 3, partial: false }, 'points')).toBe('points done');
    expect(barWord({ ...bar, value: 0, partial: false }, 'tickets')).toBe('tickets done');
  });
});

describe('tickets by state', () => {
  it('puts blocked with in progress and leaves the backlog out', () => {
    const [column] = columnsOf([
      day('2026-11-18', { backlog: 9, todo: 3, in_progress: 2, blocked: 1, in_review: 1, done: 4 }),
    ]);
    expect(column).toEqual({
      date: '2026-11-18',
      counts: { done: 4, review: 1, progress: 3, todo: 3 },
      total: 11,
    });
  });

  it('counts the days with work on them, so one alone can be said', () => {
    const columns = columnsOf([day('2026-11-17'), day('2026-11-18', { todo: 2, in_progress: 1 })]);
    expect(daysWithWork(columns)).toBe(1);
    expect(daysWithWork(columnsOf([day('2026-11-17')]))).toBe(0);
  });

  it('draws a column a day while they fit, then one at the end of each week and of the window', () => {
    const days = (count: number) =>
      Array.from({ length: count }, (_, index) => day(addDays('2026-08-21', index)));
    expect(columnsOf(days(MAX_COLUMNS))).toHaveLength(MAX_COLUMNS);
    // 90 days from Friday 21 Aug to Wednesday 18 Nov: the 12 Sundays between, and the last day.
    const weekly = columnsOf(days(90));
    expect(weekly.map((column) => column.date)).toEqual([
      '2026-08-23',
      '2026-08-30',
      '2026-09-06',
      '2026-09-13',
      '2026-09-20',
      '2026-09-27',
      '2026-10-04',
      '2026-10-11',
      '2026-10-18',
      '2026-10-25',
      '2026-11-01',
      '2026-11-08',
      '2026-11-15',
      '2026-11-18',
    ]);
    expect(columnsOf([])).toEqual([]);
  });

  it('stacks the bands from the work done up', () => {
    const column: Column = {
      date: '2026-11-18',
      counts: { done: 4, review: 0, progress: 3, todo: 2 },
      total: 9,
    };
    expect(stackOf(column)).toEqual([
      { key: 'done', from: 0, to: 4 },
      { key: 'review', from: 4, to: 4 },
      { key: 'progress', from: 4, to: 7 },
      { key: 'todo', from: 7, to: 9 },
    ]);
  });
});

describe('the forecast', () => {
  const today = '2026-11-18';

  it('says a date with its weekday, and the year only when it is not this one', () => {
    expect(dateWord('2026-11-26', today)).toBe('Thu 26 Nov');
    expect(dateWord('2027-01-29', today)).toBe('Fri 29 Jan 2027');
    expect([0, 1, 12].map(inDays)).toEqual(['today', 'tomorrow', 'in 12 days']);
  });

  it('gives the dates by which half, four in five and nineteen in twenty futures finished', () => {
    expect(oddsOf(FORECAST, today)).toEqual([
      { chance: 50, when: 'Wed 25 Nov', note: 'in 7 days' },
      { chance: 80, when: 'Mon 30 Nov', note: 'in 12 days' },
      { chance: 95, when: 'Not within ten years', note: 'too few futures finished' },
    ]);
    expect(byWord(FORECAST, today)).toBe('Finishing by the sprint’s end, Fri 27 Nov: 63% likely.');
    const { by: _, ...unasked } = FORECAST;
    expect(byWord(unasked, today)).toBeUndefined();
  });

  it('says where its numbers come from', () => {
    expect(basisOf(FORECAST)).toBe(
      'From the 11 tickets done in the last 28 days, over 10,000 simulated futures with seed 1. The same log, seed and day give the same dates.',
    );
  });

  it('calls a forecast from fewer than three tickets done a rough guess', () => {
    expect(roughWord(FORECAST)).toBeUndefined();
    expect(roughWord({ ...FORECAST, done_in_history: 1 })).toBe(
      'With 1 ticket done, this is a rough guess. It firms up after a few days of work.',
    );
  });

  it('says what would give it a forecast when there is none', () => {
    const idle: Forecast = {
      remaining: 4,
      history_days: 28,
      done_in_history: 0,
      cannot: 'No ticket was done in the last 28 days, so there is no pace to forecast from.',
    };
    expect(oddsOf(idle, today)).toEqual([]);
    expect(byWord(idle, today)).toBeUndefined();
    expect(basisOf(idle)).toBe('From the 0 tickets done in the last 28 days.');
    expect(forecastHint(idle, 28)).toBe('Look further back with 90 days, or finish a ticket.');
    expect(forecastHint(idle, 90)).toBe('Finish a ticket and the forecast starts from it.');
    expect(forecastHint({ ...idle, remaining: 0 }, 28)).toBe(
      'Add tickets to the work and the forecast starts.',
    );
  });
});

describe('the agents', () => {
  it('says the first-pass rate with what it was taken from', () => {
    expect(firstPassWord(row())).toBe('75% (3 of 4)');
    expect(firstPassWord(row({ first_pass_rate: null, judged: 0, first_pass: 0 }))).toBe('–');
  });

  it('prices only work Clara ran, and shows a dash for an agent’s own session', () => {
    expect(spentWord(row(), 4.2)).toBe('$4.20');
    expect(spentWord(row(), null)).toBe('–');
    // Sums of no runs come out as zero; that is not knowing, not free.
    expect(spentWord(row({ runs: 0, spend_usd: 0 }), 0)).toBe('–');
  });

  it('says hours as a reader does', () => {
    expect(hoursWord(null)).toBe('–');
    expect(hoursWord(0.4)).toBe('under an hour');
    expect(hoursWord(1)).toBe('1 hour');
    expect(hoursWord(2.5)).toBe('2.5 hours');
  });

  it('names the agent without its prefix, and a session with no model as its own', () => {
    expect(agentWords(row())).toEqual({ agent: 'claude', model: 'claude-sonnet-5-5' });
    expect(agentWords(row({ model: null }))).toEqual({ agent: 'claude', model: 'own session' });
  });
});

function work(extra: Partial<WorkReport> = {}): WorkReport {
  return {
    from: '2026-10-22',
    to: '2026-11-18',
    days: 28,
    rework: { done: 0, sent_back: 0, rounds: 0, rate: null },
    status_time: { todo: NONE, in_progress: NONE, blocked: NONE, in_review: NONE },
    estimates: [],
    sprints: [],
    chats: [],
    waiting: NONE,
    tokens: { per_ticket: { count: 0, p50: null, p85: null, p95: null }, weeks: [], models: [] },
    ...extra,
  };
}

describe('how the work went', () => {
  it('says hours up to two days, then days', () => {
    expect([null, 0, 0.4, 1, 7.6, 47, 48, 61].map(tookWord)).toEqual([
      '–',
      'under an hour',
      'under an hour',
      '1 hour',
      '8 hours',
      '47 hours',
      '2 days',
      '2.5 days',
    ]);
    expect([null, 0, 0.33, 1].map(percentWord)).toEqual(['–', '0%', '33%', '100%']);
  });

  it('gives the share of the work done that was sent back', () => {
    expect(workFiguresOf(work()).map((figure) => [figure.value, figure.note])).toEqual([
      ['–', 'Nothing done in the window.'],
    ]);
    const figures = workFiguresOf(
      work({
        rework: { done: 3, sent_back: 1, rounds: 2, rate: 0.33 },
        status_time: {
          todo: NONE,
          in_progress: NONE,
          blocked: NONE,
          in_review: { count: 3, p50: 2, p85: 30, p95: 30 },
        },
      }),
    );
    expect(figures.map((figure) => [figure.label, figure.value, figure.note])).toEqual([
      ['Sent back', '33%', '1 of 3 done, 2 times in all'],
    ]);
    const quick = { count: 4, p50: 0, p85: 0, p95: 0.2 };
    const clean = workFiguresOf(
      work({
        rework: { done: 4, sent_back: 0, rounds: 0, rate: 0 },
        status_time: { todo: NONE, in_progress: NONE, blocked: NONE, in_review: quick },
      }),
    );
    expect(clean.map((figure) => figure.note)).toEqual(['None of 4 tickets done']);
  });

  it('adds the time waiting for a person and the tokens a ticket took, once there are any (D-176)', () => {
    const figures = workFiguresOf(
      work({
        rework: { done: 3, sent_back: 0, rounds: 0, rate: 0 },
        waiting: { count: 3, p50: 5, p85: 20, p95: 20 },
        tokens: {
          per_ticket: { count: 2, p50: 1_240_000, p85: 3_000_000, p95: 3_000_000 },
          weeks: [],
          models: [],
        },
      }),
    );
    expect(figures.map((figure) => [figure.label, figure.value, figure.note])).toEqual([
      ['Sent back', '0%', 'None of 3 tickets done'],
      [
        'Waiting for a person',
        '5 hours',
        'Median of 3 tickets: in review, blocked, or a chat waiting',
      ],
      ['Tokens per ticket', '1.2M', 'Median of 2 tickets that reported them'],
    ]);
  });

  it('stacks the weeks of tokens by model, and past five models folds the rest into Other', () => {
    const row = (model: string, total: number) => ({
      model,
      chats: 1,
      runs: 0,
      input: total,
      output: 0,
      cache_read: 0,
      cache_write: 0,
      total,
    });
    const few = tokenColumnsOf({
      per_ticket: NONE,
      models: [row('claude-sonnet-5-5', 30), row('claude-haiku-5-5', 10)],
      weeks: [
        { week: '2026-11-02', models: { 'claude-haiku-5-5': 10 }, total: 10 },
        { week: '2026-11-09', models: { 'claude-sonnet-5-5': 30 }, total: 30 },
      ],
    });
    expect(few.series).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(few.columns.map((column) => column.values)).toEqual([
      [0, 10],
      [30, 0],
    ]);
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const many = tokenColumnsOf({
      per_ticket: NONE,
      models: names.map((name, at) => row(name, 60 - at)),
      weeks: [
        {
          week: '2026-11-09',
          models: Object.fromEntries(names.map((name, at) => [name, 60 - at])),
          total: 345,
        },
      ],
    });
    expect(many.series).toEqual(['a', 'b', 'c', 'd', 'Other']);
    expect(many.columns[0]?.values).toEqual([60, 59, 58, 57, 56 + 55]);
    expect(many.columns[0]?.total).toBe(345);
  });

  it('says how far a sprint moved from what it started with', () => {
    const sprint = { sprint: 'S1', name: 'Refunds', done: 5, returned: 1 };
    expect(scopeWord({ ...sprint, committed: 10, at_close: 13 })).toBe('10 to 13 points, 3 more');
    expect(scopeWord({ ...sprint, committed: 10, at_close: 8 })).toBe('10 to 8 points, 2 fewer');
    expect(scopeWord({ ...sprint, committed: 1, at_close: 1 })).toBe('1 to 1 point, unchanged');
  });

  it('names a chat row by its model and effort, and its first pass with what it was taken from', () => {
    const row = {
      model: null,
      effort: null,
      chats: 2,
      done: 0,
      judged: 0,
      first_pass: 0,
      first_pass_rate: null,
      hours: NONE,
    };
    expect(chatWords(row)).toEqual({ model: 'no model given', effort: 'default effort' });
    expect(chatPassWord(row)).toBe('–');
    expect(
      chatPassWord({ ...row, model: 'opus', judged: 2, first_pass: 1, first_pass_rate: 0.5 }),
    ).toBe('50% (1 of 2)');
  });
});

describe('where the charts draw', () => {
  it('gives each bar a slot, narrower than it and never wider than 48', () => {
    // 400 wide less the margins (36 left, 12 right) is 352: four slots of 88.
    const slots = slotsOf(4, 5, 400, 200, 'bars');
    expect(slots.slot).toBe(88);
    expect(slots.width).toBe(48);
    expect(slots.x(0)).toBe(36 + 20);
    expect(slots.centre(1)).toBe(36 + 88 + 44);
    expect(slots.ticks).toEqual([0, 1, 2, 3, 4, 5]);
    expect(slots.y(0)).toBe(slots.bottom);
    expect(slots.y(5)).toBe(slots.top);
    const narrow = slotsOf(10, 5, 136, 200, 'bars');
    // 136 wide less the margins is 88: ten slots of 8.8, each bar 0.6 of its slot.
    expect(narrow.width).toBeCloseTo(5.28, 5);
  });

  it('fills a column’s slot but for the gap between columns', () => {
    const slots = slotsOf(22, 10, 400, 200, 'columns');
    expect(slots.slot).toBe(16);
    expect(slots.width).toBe(16 - GAP);
    expect(slots.x(1)).toBe(36 + 16 + GAP / 2);
  });

  it('finds the slot under the pointer, kept within the plot', () => {
    const slots = slotsOf(4, 5, 400, 200, 'bars');
    expect(slotAt(slots, 0)).toBe(0);
    expect(slotAt(slots, 36 + 88 + 1)).toBe(1);
    expect(slotAt(slots, 999)).toBe(3);
    expect(slotAt(slotsOf(1, 5, 400, 200, 'bars'), 300)).toBe(0);
  });

  it('rounds a bar’s top and keeps its foot square on the baseline', () => {
    expect(barPath(10, 50, 20, 100, true)).toBe(
      `M10 100V${50 + RADIUS}A4 4 0 0 1 14 50H26A4 4 0 0 1 30 54V100Z`,
    );
    expect(barPath(10, 50, 20, 100, false)).toBe('M10 100V50H30V100Z');
    // A bar shorter than the rounding is rounded only as far as it is tall.
    expect(barPath(10, 98, 20, 100, true)).toBe(
      'M10 100V100A2 2 0 0 1 12 98H28A2 2 0 0 1 30 100V100Z',
    );
    // Nothing to draw for nothing.
    expect(barPath(10, 100, 20, 100, true)).toBe('');
  });

  it('stacks a column’s bands with a gap between each, rounding only the top one', () => {
    const slots = slotsOf(1, 10, 400, 212, 'columns');
    // 212 high less the margins (12 top, 28 bottom) is 172 for 10: 17.2 a ticket.
    const column: Column = {
      date: '2026-11-18',
      counts: { done: 5, review: 0, progress: 3, todo: 2 },
      total: 10,
    };
    const segments = segmentsOf(column, slots, 0);
    expect(segments.map((segment) => segment.key)).toEqual(['done', 'progress', 'todo']);
    const [done, progress, todo] = segments.map((segment) => segment.path);
    // The work done sits on the baseline, square, up to 5.
    expect(done).toBe(`M37 184V${slots.y(5)}H387V184Z`);
    // Each band above starts a gap over the one below it.
    expect(progress?.startsWith(`M37 ${slots.y(5) - GAP}V`)).toBe(true);
    expect(progress).not.toContain('A');
    expect(todo).toContain('A');
    expect(
      segmentsOf(
        { ...column, counts: { done: 0, review: 0, progress: 0, todo: 0 }, total: 0 },
        slots,
        0,
      ),
    ).toEqual([]);
  });

  it('labels a slot at its middle where there is room, else from the plot’s edges inward', () => {
    const roomy = slotsOf(4, 5, 400, 200, 'bars');
    expect(anchorOf(roomy, 0, 4)).toBe('middle');
    expect(labelX(roomy, 1, 'middle')).toBe(roomy.centre(1));
    const tight = slotsOf(28, 5, 400, 200, 'columns');
    expect([0, 1, 2].map((place) => anchorOf(tight, place, 3))).toEqual(['start', 'middle', 'end']);
    expect(anchorOf(tight, 0, 1)).toBe('middle');
    expect(labelX(tight, 0, 'start')).toBe(tight.x(0));
    expect(labelX(tight, 27, 'end')).toBe(tight.x(27) + tight.width);
  });
});
