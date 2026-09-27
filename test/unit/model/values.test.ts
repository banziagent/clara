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
    'yesterday',
    '',
  ])('refuses %j', (text) => {
    expect(canonicalTimestamp(text)).toBeUndefined();
    expect(isTimestamp(text)).toBe(false);
  });

  it('says yes to anything it can canonicalise', () => {
    expect(isTimestamp('2026-11-16T18:02:11Z')).toBe(true);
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
