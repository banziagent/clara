/** Words and numbers as the web app writes them (docs/DESIGN.md, "Words"). */
import { describe, expect, it } from 'vitest';
import { filterChoices } from '../../../web/lib/choices.js';
import {
  actorName,
  andList,
  criteriaMet,
  dateSpan,
  fieldLabel,
  initials,
  isAgent,
  plural,
  priorityLabel,
  relativeTime,
  STATUSES,
  shortDate,
  spans,
  stampTime,
  statusLabel,
  tabTitle,
  tokenAmount,
  tokenWord,
  utcStamp,
} from '../../../web/lib/format.js';
import { HUES, hueOf } from '../../../web/lib/hue.js';
import type { Choice } from '../../../web/state/ui.js';

const NOW = Date.parse('2026-11-17T12:00:00Z');

describe('format', () => {
  it('shows the commands a message quotes as code, and stray backticks as written', () => {
    expect(spans('Fix those settings. `clara config` shows them.')).toEqual([
      { text: 'Fix those settings. ', code: false, at: 0 },
      { text: 'clara config', code: true, at: 21 },
      { text: ' shows them.', code: false, at: 34 },
    ]);
    expect(spans('`clara trust`')).toEqual([{ text: 'clara trust', code: true, at: 1 }]);
    expect(spans('a stray ` mark')).toEqual([{ text: 'a stray ` mark', code: false, at: 0 }]);
    expect(spans('`one` and ` two')).toEqual([{ text: '`one` and ` two', code: false, at: 0 }]);
    expect(spans('')).toEqual([{ text: '', code: false, at: 0 }]);
  });

  it('names every status in sentence case', () => {
    expect(STATUSES.map(statusLabel)).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'Blocked',
      'In review',
      'Done',
    ]);
    expect(statusLabel('someday')).toBe('someday');
  });

  it('names priorities with their code', () => {
    expect(priorityLabel('p0')).toBe('Urgent (P0)');
    expect(priorityLabel('p3')).toBe('Low (P3)');
    expect(priorityLabel('p9')).toBe('p9');
  });

  it('names agents by their profile and gives marks their letters', () => {
    expect(isAgent('agent:claude')).toBe(true);
    expect(isAgent('ada')).toBe(false);
    expect(isAgent(undefined)).toBe(false);
    expect(actorName('agent:claude')).toBe('claude');
    expect(actorName('Ada Lovelace')).toBe('Ada Lovelace');
    expect(initials('agent:claude')).toBe('C');
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('grace.hopper')).toBe('GH');
    expect(initials('bharat')).toBe('BH');
  });

  it('writes recent times relative and old ones as dates', () => {
    const ago = (ms: number) => new Date(NOW - ms).toISOString();
    expect(relativeTime(ago(10_000), NOW)).toBe('just now');
    expect(relativeTime(ago(4 * 60_000), NOW)).toBe('4 min ago');
    expect(relativeTime(ago(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(relativeTime(ago(2 * 86_400_000), NOW)).toBe('2 d ago');
    expect(relativeTime('2026-01-05T09:00:00Z', NOW)).toBe('5 Jan 2026');
    expect(relativeTime(new Date(NOW + 60_000).toISOString(), NOW)).toBe('just now');
    expect(relativeTime('not a time', NOW)).toBe('not a time');
    expect(shortDate('2026-11-17')).toBe('17 Nov 2026');
    expect(shortDate('soon')).toBe('soon');
    expect(utcStamp('2026-11-19T09:05:42Z')).toBe('19 Nov 2026, 09:05');
    expect(utcStamp('2026-11-19T23:30:00-02:00')).toBe('20 Nov 2026, 01:30');
    expect(utcStamp('not a time')).toBe('not a time');
    expect(dateSpan('2026-11-16', '2026-11-20')).toBe('16–20 Nov 2026');
    expect(dateSpan('2026-11-28', '2026-12-04')).toBe('28 Nov – 4 Dec 2026');
    expect(dateSpan('2026-12-29', '2027-01-09')).toBe('29 Dec 2026 – 9 Jan 2027');
    expect(dateSpan('2026-11-16', '2026-11-16')).toBe('16 Nov 2026');
    expect(dateSpan('2026-11-16', undefined)).toBe('From 16 Nov 2026');
    expect(dateSpan(undefined, '2026-11-20')).toBe('Until 20 Nov 2026');
    expect(dateSpan(undefined, undefined)).toBeUndefined();
    expect(dateSpan('soon', '2026-11-20')).toBe('soon – 20 Nov 2026');
    // In the reader's zone: built from local parts, so the test reads the same anywhere.
    const local = new Date(2026, 10, 17, 9, 5).toISOString();
    expect(stampTime(local)).toBe('17 Nov 2026, 09:05');
    expect(stampTime('soon')).toBe('soon');
  });

  it('counts and labels', () => {
    expect(plural(1, 'ticket')).toBe('1 ticket');
    expect(plural(3, 'ticket')).toBe('3 tickets');
    expect(plural(2, 'query', 'queries')).toBe('2 queries');
  });

  it('writes a count of tokens short, as a person reads it (D-176)', () => {
    expect(tokenAmount(0)).toBe('0');
    expect(tokenAmount(850)).toBe('850');
    expect(tokenAmount(999)).toBe('999');
    expect(tokenAmount(1000)).toBe('1k');
    expect(tokenAmount(1240)).toBe('1.2k');
    expect(tokenAmount(48_300)).toBe('48k');
    expect(tokenAmount(999_400)).toBe('999k');
    expect(tokenAmount(999_600)).toBe('1M');
    expect(tokenAmount(3_420_000)).toBe('3.4M');
    expect(tokenAmount(25_600_000)).toBe('26M');
    expect(tokenWord(1)).toBe('1 token');
    expect(tokenWord(1240)).toBe('1.2k tokens');
    expect(fieldLabel('blocked_reason')).toBe('Blocked reason');
  });

  it('joins a list as a sentence would, with no comma before the last', () => {
    expect(andList([])).toBe('');
    expect(andList(['CLA-2'])).toBe('CLA-2');
    expect(andList(['CLA-2', 'CLA-3'])).toBe('CLA-2 and CLA-3');
    expect(andList(['CLA-2', 'CLA-3', 'CLA-4'])).toBe('CLA-2, CLA-3 and CLA-4');
  });

  it('says how many acceptance criteria are met, one criterion in the singular', () => {
    expect(criteriaMet(0, 0)).toBe('No acceptance criteria.');
    expect(criteriaMet(1, 1)).toBe('Its one acceptance criterion is met.');
    expect(criteriaMet(0, 1)).toBe('Its one acceptance criterion is not met yet.');
    expect(criteriaMet(3, 3)).toBe('All 3 acceptance criteria met.');
    expect(criteriaMet(1, 3)).toBe('1 of 3 acceptance criteria met.');
  });
});

describe('hueOf', () => {
  it('gives every name one of the six hues, the same every time, whatever its case', () => {
    for (const name of ['claude', 'codex', 'gemini', 'aider', 'cursor', 'x', '']) {
      const hue = hueOf(name);
      expect(hue).toBeGreaterThanOrEqual(1);
      expect(hue).toBeLessThanOrEqual(HUES);
      expect(hueOf(name.toUpperCase())).toBe(hue);
    }
  });

  it('spreads common agent names over more than one hue', () => {
    const hues = new Set(['claude', 'codex', 'gemini', 'aider', 'cursor', 'copilot'].map(hueOf));
    expect(hues.size).toBeGreaterThan(2);
  });
});

describe('filterChoices', () => {
  const choice = (label: string, keywords?: string, group?: string): Choice => ({
    id: label,
    label,
    ...(keywords === undefined ? {} : { keywords }),
    ...(group === undefined ? {} : { group }),
    run() {},
  });
  const all = [
    choice('Go to board', 'g b', 'Views'),
    choice('Add ticket', 'new create c', 'Actions'),
    choice('Fix the login board', 'CLA-12', 'Tickets'),
    choice('Board settings', undefined, 'Views'),
  ];

  it('keeps everything, in order, when nothing is typed', () => {
    expect(filterChoices(all, '  ').map((c) => c.label)).toEqual(all.map((c) => c.label));
  });

  it('needs every word typed, and puts labels that start with it first', () => {
    expect(filterChoices(all, 'board').map((c) => c.label)).toEqual([
      'Board settings',
      'Go to board',
      'Fix the login board',
    ]);
    expect(filterChoices(all, 'board login').map((c) => c.label)).toEqual(['Fix the login board']);
  });

  it('finds a choice by its keywords and group', () => {
    expect(filterChoices(all, 'cla-12').map((c) => c.label)).toEqual(['Fix the login board']);
    expect(filterChoices(all, 'new').map((c) => c.label)).toEqual(['Add ticket']);
    expect(filterChoices(all, 'actions').map((c) => c.label)).toEqual(['Add ticket']);
    expect(filterChoices(all, 'nothing like it')).toEqual([]);
  });
});

describe('tabTitle', () => {
  it('names the project, with the tickets waiting on the person in front', () => {
    expect(tabTitle(0, 'fresh')).toBe('fresh · Clara');
    expect(tabTitle(2, 'fresh')).toBe('(2) fresh · Clara');
    expect(tabTitle(1)).toBe('(1) Clara');
    expect(tabTitle(0, '')).toBe('Clara');
  });
});
