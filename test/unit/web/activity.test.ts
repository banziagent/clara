import { describe, expect, it } from 'vitest';
import type { Event } from '../../../web/client/types.js';
import {
  actorsOf,
  byDay,
  clockTime,
  dayBefore,
  dayHeading,
  localDay,
} from '../../../web/views/activity/facts.js';

/** A moment in the zone the tests run in, so the days below hold in any zone. */
function at(year: number, month: number, day: number, hour = 12, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

let count = 0;
function event(ts: string, actor = 'ada', kind = 'moved'): Event {
  count++;
  return { v: 1, id: `E${count}`, ts, actor, kind };
}

describe('days', () => {
  it('reads a moment as the day and time where the reader is', () => {
    expect(localDay(at(2026, 11, 18, 0, 5))).toBe('2026-11-18');
    expect(localDay(at(2026, 11, 18, 23, 59))).toBe('2026-11-18');
    expect(clockTime(at(2026, 11, 18, 9, 5))).toBe('09:05');
    expect(localDay('not a time')).toBe('not a time');
    expect(clockTime('not a time')).toBe('not a time');
  });

  it('counts back a day on the calendar, across months, years and leap days', () => {
    expect(dayBefore('2026-11-18')).toBe('2026-11-17');
    expect(dayBefore('2026-12-01')).toBe('2026-11-30');
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
    expect(dayBefore('2028-03-01')).toBe('2028-02-29');
  });

  it('heads today and yesterday by name, and other days by date', () => {
    expect(dayHeading('2026-11-18', '2026-11-18')).toBe('Today');
    expect(dayHeading('2026-11-17', '2026-11-18')).toBe('Yesterday');
    expect(dayHeading('2026-11-16', '2026-11-18')).toBe('16 Nov 2026');
  });

  it('puts the events under their days, newest first as given', () => {
    const events = [
      event(at(2026, 11, 18, 10)),
      event(at(2026, 11, 18, 9)),
      event(at(2026, 11, 17, 18)),
      event(at(2026, 11, 12, 8)),
    ];
    const groups = byDay(events, '2026-11-18');
    expect(groups.map((group) => [group.heading, group.events.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
      ['12 Nov 2026', 1],
    ]);
    expect(groups[0]?.events).toEqual(events.slice(0, 2));
    expect(byDay([], '2026-11-18')).toEqual([]);
  });
});

describe('who the feed narrows to', () => {
  it('lists the people, then the agents, then anyone else the events name, once each', () => {
    const events = [
      event(at(2026, 11, 18), 'agent:claude'),
      event(at(2026, 11, 18), 'system'),
      event(at(2026, 11, 18), 'agent:old'),
      event(at(2026, 11, 18), 'grace'),
      event(at(2026, 11, 18), 'ada'),
      event(at(2026, 11, 18), 'grace'),
    ];
    expect(actorsOf(['linus', 'ada'], ['codex', 'claude'], events)).toEqual([
      'ada',
      'linus',
      'agent:claude',
      'agent:codex',
      'grace',
      'agent:old',
      'system',
    ]);
    expect(actorsOf([], [], [])).toEqual([]);
  });
});
