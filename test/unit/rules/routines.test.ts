import { describe, expect, it } from 'vitest';
import { nextOccurrence, occurrence, routineOrigin } from '../../../library/rules/routines.js';

describe('occurrence', () => {
  it('is today for a daily routine', () => {
    expect(occurrence('daily', '2026-11-24')).toBe('2026-11-24');
  });

  it('is the latest of the weekday on or before today, across a month and a year', () => {
    // 2026-11-23 is a Monday.
    expect(occurrence('weekly:mon', '2026-11-23')).toBe('2026-11-23');
    expect(occurrence('weekly:mon', '2026-11-29')).toBe('2026-11-23');
    expect(occurrence('weekly:sun', '2026-11-23')).toBe('2026-11-22');
    expect(occurrence('weekly:tue', '2026-11-23')).toBe('2026-11-17');
    expect(occurrence('weekly:fri', '2026-12-02')).toBe('2026-11-27');
    expect(occurrence('weekly:thu', '2027-01-02')).toBe('2026-12-31');
  });

  it('is the latest of the day of the month, across a year', () => {
    expect(occurrence('monthly:1', '2026-11-01')).toBe('2026-11-01');
    expect(occurrence('monthly:15', '2026-11-14')).toBe('2026-10-15');
    expect(occurrence('monthly:15', '2026-11-30')).toBe('2026-11-15');
    expect(occurrence('monthly:28', '2027-01-03')).toBe('2026-12-28');
    expect(occurrence('monthly:28', '2027-03-01')).toBe('2027-02-28');
  });

  it('refuses a schedule or a date it does not know', () => {
    expect(() => occurrence('weekly:xyz', '2026-11-24')).toThrow('Not a schedule');
    expect(() => occurrence('hourly', '2026-11-24')).toThrow('Not a schedule');
    expect(() => occurrence('daily', 'someday')).toThrow('Not a date');
  });
});

describe('nextOccurrence', () => {
  it('is a day, a week or a month on', () => {
    expect(nextOccurrence('daily', '2026-12-31')).toBe('2027-01-01');
    expect(nextOccurrence('weekly:mon', '2026-11-30')).toBe('2026-12-07');
    expect(nextOccurrence('monthly:28', '2027-01-28')).toBe('2027-02-28');
    expect(nextOccurrence('monthly:5', '2026-12-05')).toBe('2027-01-05');
  });
});

describe('routineOrigin', () => {
  it('names the routine and the day, as a valid origin', () => {
    expect(routineOrigin('deps-audit', '2026-11-23')).toBe('routine:deps-audit/2026-11-23');
  });
});
