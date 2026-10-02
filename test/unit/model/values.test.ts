import { describe, expect, it } from 'vitest';
import {
  canonicalTimestamp,
  isBranchName,
  isDate,
  isLabel,
  isPullRequest,
  isSingleLine,
  isTimestamp,
  unique,
} from '../../../library/model/values.js';
import { fc } from '../../helpers/property.js';

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
const NEXT_LINE = String.fromCharCode(0x85);

describe('timestamps', () => {
  it('keeps the canonical form as it is', () => {
    expect(canonicalTimestamp('2026-11-16T18:02:11Z')).toBe('2026-11-16T18:02:11Z');
  });

  it('turns an offset into UTC and drops fractions of a second', () => {
    expect(canonicalTimestamp('2026-11-16T20:02:11+02:00')).toBe('2026-11-16T18:02:11Z');
    expect(canonicalTimestamp('2026-11-16T18:02:11.987Z')).toBe('2026-11-16T18:02:11Z');
    expect(canonicalTimestamp('2026-11-16T13:32:11-04:30')).toBe('2026-11-16T18:02:11Z');
  });

  it.each([
    '2026-11-16',
    '2026-11-16T18:02:11',
    '2026-11-16 18:02:11Z',
    '2026-13-16T18:02:11Z',
    '2026-11-16T25:02:11Z',
    // Regression: Node's Date.parse rolled these over to another day, where Bun refuses them.
    '2026-02-30T10:00:00Z',
    '2026-02-29T10:00:00Z',
    '2026-04-31T10:00:00+02:00',
    '1900-02-29T00:00:00Z',
    '2026-11-17T24:00:00Z',
    '2026-11-17T23:60:00Z',
    '2026-11-17T23:59:60Z',
    '2026-11-17T10:00:00+24:00',
    '2026-11-17T10:00:00+02:60',
    // An offset that leaves the four-digit years.
    '0000-01-01T00:00:00+01:00',
    '9999-12-31T23:30:00-01:00',
    'yesterday',
    '',
  ])('refuses %j', (text) => {
    expect(canonicalTimestamp(text)).toBeUndefined();
    expect(isTimestamp(text)).toBe(false);
  });

  it('says yes to anything it can canonicalise', () => {
    expect(isTimestamp('2026-11-16T18:02:11Z')).toBe(true);
    expect(isTimestamp('2028-02-29T00:00:00Z')).toBe(true);
    expect(isTimestamp('2000-02-29T00:00:00Z')).toBe(true);
    expect(canonicalTimestamp('0000-01-01T00:30:00+00:30')).toBe('0000-01-01T00:00:00Z');
  });

  it('agrees with the calendar for any date and time, in any zone', () => {
    const two = (n: number) => String(n).padStart(2, '0');
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9999 }),
        fc.integer({ min: 0, max: 13 }),
        fc.integer({ min: 0, max: 32 }),
        fc.integer({ min: 0, max: 25 }),
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        fc.constantFrom('Z', '.5Z', '+00:00', '+05:30', '-11:00', '+14:00'),
        (year, month, day, hour, minute, second, zone) => {
          const text = `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}${zone}`;
          const got = canonicalTimestamp(text);
          // The reference, apart from the code under test: a day the calendar has (a Date
          // set to it lands on it), and a time on a clock.
          const probe = new Date(0);
          probe.setUTCFullYear(year, month - 1, day);
          const real =
            hour < 24 &&
            minute < 60 &&
            second < 60 &&
            month >= 1 &&
            month <= 12 &&
            day >= 1 &&
            probe.getUTCMonth() === month - 1 &&
            probe.getUTCDate() === day;
          if (!real) return got === undefined;
          const offset = zone.startsWith('+') || zone.startsWith('-') ? zone : '+00:00';
          const sign = offset.startsWith('-') ? -1 : 1;
          const shift = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4)));
          const utc = new Date(0);
          utc.setUTCFullYear(year, month - 1, day);
          utc.setUTCHours(hour, minute - shift, second, 0);
          const iso = utc.toISOString();
          const want = iso.length === 24 ? `${iso.slice(0, 19)}Z` : undefined;
          return got === want && (got === undefined || canonicalTimestamp(got) === got);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe('dates', () => {
  it('accepts real calendar dates', () => {
    expect(isDate('2026-11-16')).toBe(true);
    expect(isDate('2028-02-29')).toBe(true);
  });

  it.each(['2026-02-30', '2027-02-29', '2026-00-10', '2026-11-32', '26-11-16', '2026/11/16', ''])(
    'refuses %j',
    (text) => {
      expect(isDate(text)).toBe(false);
    },
  );
});

describe('labels', () => {
  it.each(['auth', 'area:auth', 'kind/bug', 'good first issue', 'c++', 'v1.2', 'ünïcode', '2fa'])(
    'accepts %j',
    (text) => {
      expect(isLabel(text)).toBe(true);
    },
  );

  it.each(['', ' auth', 'auth ', 'a,b', '-flag', '[x]', 'a\nb', 'x'.repeat(50)])(
    'refuses %j',
    (text) => {
      expect(isLabel(text)).toBe(false);
    },
  );
});

describe('branch names', () => {
  it.each(['main', 'clara/gen-12-add-email-sign-in', 'release/1.2', 'a'])('accepts %j', (text) => {
    expect(isBranchName(text)).toBe(true);
  });

  it.each([
    '',
    '-rf',
    '--upload-pack=x',
    'a..b',
    'a//b',
    'a/',
    'a.',
    'a.lock',
    'has space',
    'semi;colon',
    'tilde~1',
    'x'.repeat(201),
  ])('refuses %j', (text) => {
    expect(isBranchName(text)).toBe(false);
  });
});

describe('pull requests', () => {
  it('accepts a number or an https address', () => {
    expect(isPullRequest('42')).toBe(true);
    expect(isPullRequest('https://github.com/acme/app/pull/42')).toBe(true);
  });

  it.each([
    '',
    '0',
    '042',
    '-1',
    'http://example.com/pull/1',
    'https://a b',
    'javascript:alert(1)',
  ])('refuses %j', (text) => {
    expect(isPullRequest(text)).toBe(false);
  });
});

describe('single lines', () => {
  it('accepts ordinary text', () => {
    expect(isSingleLine('Add email sign-in')).toBe(true);
    expect(isSingleLine('')).toBe(true);
  });

  it.each([
    ' padded',
    'padded ',
    'two\nlines',
    'tab\there',
    'bell\u0007',
    `next${NEXT_LINE}line`,
    `line${LINE_SEPARATOR}separator`,
    `paragraph${PARAGRAPH_SEPARATOR}separator`,
  ])('refuses %j', (text) => {
    expect(isSingleLine(text)).toBe(false);
  });
});

describe('unique', () => {
  it('keeps the first of each, in order', () => {
    expect(unique(['b', 'a', 'b', 'c', 'a'])).toEqual(['b', 'a', 'c']);
    expect(unique([])).toEqual([]);
  });
});
