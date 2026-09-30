import { describe, expect, it } from 'vitest';
import {
  isLogPath,
  logPathFor,
  parseLog,
  serializeEvent,
  sortEvents,
} from '../../../library/format/events.js';
import type { Event } from '../../../library/model/types.js';

const moved: Event = {
  v: 1,
  id: '01JD3KQ8000000000000000001',
  ts: '2026-11-17T09:31:55Z',
  actor: 'agent:claude',
  kind: 'moved',
  ticket: 'GEN-12',
  data: { from: 'todo', to: 'in_progress' },
};

describe('where an event is stored', () => {
  it('puts each month in its own file', () => {
    expect(logPathFor('2026-11-17T09:31:55Z')).toBe('activity/2026-11.jsonl');
    expect(logPathFor('2027-01-01T00:00:00Z')).toBe('activity/2027-01.jsonl');
  });

  it('recognises a log file by its path', () => {
    expect(isLogPath('activity/2026-11.jsonl')).toBe(true);
    expect(isLogPath('activity/2026-11.json')).toBe(false);
    expect(isLogPath('activity/notes.jsonl')).toBe(false);
    expect(isLogPath('tickets/activity/2026-11.jsonl')).toBe(false);
    expect(isLogPath('activity/2026-11.jsonl.bak')).toBe(false);
  });
});

describe('writing an event', () => {
  it('writes the line from the specification', () => {
    expect(serializeEvent(moved)).toBe(
      '{"v":1,"id":"01JD3KQ8000000000000000001","ts":"2026-11-17T09:31:55Z","actor":"agent:claude","kind":"moved","ticket":"GEN-12","data":{"from":"todo","to":"in_progress"}}',
    );
  });

  it('writes keys in a fixed order however the object was built', () => {
    const shuffled = Object.fromEntries(Object.entries(moved).reverse()) as unknown as Event;
    expect(serializeEvent(shuffled)).toBe(serializeEvent(moved));
  });

  it('leaves out a ticket or data that is not there', () => {
    const event: Event = {
      v: 1,
      id: '01JD3KQ8000000000000000002',
      ts: '2026-11-17T09:32:00Z',
      actor: 'sherwin',
      kind: 'sprint_started',
      data: {},
    };
    expect(serializeEvent(event)).toBe(
      '{"v":1,"id":"01JD3KQ8000000000000000002","ts":"2026-11-17T09:32:00Z","actor":"sherwin","kind":"sprint_started"}',
    );
  });

  it('keeps text with line breaks on one line', () => {
    const line = serializeEvent({ ...moved, kind: 'commented', data: { text: 'first\nsecond' } });
    expect(line).not.toContain('\n');
    expect(parseLog(line).events[0]?.data).toEqual({ text: 'first\nsecond' });
  });
});

describe('reading a log file', () => {
  it('reads back what was written', () => {
    const second: Event = { ...moved, id: '01JD3KQ8000000000000000003', kind: 'teleported' };
    const text = [serializeEvent(moved), serializeEvent(second), ''].join('\n');
    expect(parseLog(text)).toEqual({ events: [moved, second], problems: [] });
  });

  it('reads an empty file, blank lines and Windows line endings', () => {
    expect(parseLog('')).toEqual({ events: [], problems: [] });
    const text = ['', serializeEvent(moved), '   ', ''].join('\r\n');
    expect(parseLog(text).events).toEqual([moved]);
  });

  it('reports a line it cannot read and carries on', () => {
    const lines = [
      serializeEvent(moved),
      '{"v":1,"id":"01JD3KQ8000000000000000004","ts":"2026-11-17T09:33:00Z","actor":"she',
      '<<<<<<< HEAD',
      '[1, 2]',
      '"text"',
      '{"v":2,"id":"x","ts":"2026-11-17T09:33:00Z","actor":"sherwin","kind":"moved"}',
      '{"v":1,"ts":"2026-11-17T09:33:00Z","actor":"sherwin","kind":"moved"}',
      '{"v":1,"id":"01JD3KQ8000000000000000007","ts":"yesterday","actor":"sherwin","kind":"moved"}',
      '{"v":1,"id":"01JD3KQ8000000000000000008","ts":"2026-11-17T09:33:00Z","kind":"moved"}',
      '{"v":1,"id":"01JD3KQ8000000000000000009","ts":"2026-11-17T09:33:00Z","actor":"sherwin"}',
      '{"v":1,"id":"zz-merged","ts":"2026-11-17T09:33:00Z","actor":"sherwin","kind":"moved"}',
      '{"v":1,"id":"81JD3KQ8000000000000000000","ts":"2026-11-17T09:33:00Z","actor":"sherwin","kind":"moved"}',
      serializeEvent({ ...moved, id: '01JD3KQ8000000000000000005' }),
    ];
    const { events, problems } = parseLog(lines.join('\n'));
    expect(events.map((event) => event.id)).toEqual([
      '01JD3KQ8000000000000000001',
      '01JD3KQ8000000000000000005',
    ]);
    expect(problems).toEqual([
      { line: 2, message: 'Line 2 is not valid JSON.' },
      { line: 3, message: 'Line 3 is not valid JSON.' },
      { line: 4, message: 'Line 4 is not a JSON object.' },
      { line: 5, message: 'Line 5 is not a JSON object.' },
      { line: 6, message: 'Line 6 has a version this Clara does not read.' },
      { line: 7, message: 'Line 7 has no id.' },
      { line: 8, message: 'Line 8 has no valid time.' },
      { line: 9, message: 'Line 9 has no actor.' },
      { line: 10, message: 'Line 10 has no kind.' },
      { line: 11, message: 'Line 11 has an id that is not a ULID.' },
      { line: 12, message: 'Line 12 has an id that is not a ULID.' },
    ]);
  });

  // Regression (M1 review): replay sorts by id, so a line with an id such as "zz-merged"
  // sorted after every real event and had the last word on the ticket forever.
  it('reads a ULID written in lower case as the same event in upper case', () => {
    const line = serializeEvent({ ...moved, id: '01JD3KQ8000000000000000006' }).replace(
      '01JD3KQ8000000000000000006',
      '01jd3kq8000000000000000006',
    );
    expect(parseLog(line).events.map((event) => event.id)).toEqual(['01JD3KQ8000000000000000006']);
  });

  it('ignores a ticket or data of the wrong shape rather than losing the event', () => {
    const line =
      '{"v":1,"id":"01JD3KQ8000000000000000006","ts":"2026-11-17T09:33:00Z","actor":"sherwin","kind":"moved","ticket":12,"data":["a"],"future":true}';
    expect(parseLog(line).events).toEqual([
      {
        v: 1,
        id: '01JD3KQ8000000000000000006',
        ts: '2026-11-17T09:33:00Z',
        actor: 'sherwin',
        kind: 'moved',
      },
    ]);
  });
});

describe('sortEvents', () => {
  it('puts events in order and drops the repeats a merge leaves behind', () => {
    const at = (n: number): Event => ({ ...moved, id: `01JD3KQ800000000000000000${n}` });
    const merged = [at(3), at(1), at(2), at(3), at(1)];
    expect(sortEvents(merged).map((event) => event.id.slice(-1))).toEqual(['1', '2', '3']);
    expect(merged).toHaveLength(5);
    expect(sortEvents([])).toEqual([]);
  });
});
