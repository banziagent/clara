/** How the runs view says what a run did: the same words as `clara runs` and `clara logs`. */
import { describe, expect, it } from 'vitest';
import { ENDED } from '../../../library/model/outcomes.js';
import type { RunLogLine } from '../../../web/client/types.js';
import {
  askWhat,
  dollars,
  duration,
  logEntry,
  runTone,
  runTook,
  runWord,
  sinceStart,
} from '../../../web/lib/runs.js';

const line = (event: Record<string, unknown>): RunLogLine =>
  ({ ts: '2026-11-02T10:00:00.000Z', attempt: 1, event }) as RunLogLine;

describe('runWord and runTone', () => {
  it('says what a run still going is doing', () => {
    expect(runWord({ state: 'running', outcome: null })).toBe('Running');
    expect(runWord({ state: 'checking', outcome: null })).toBe('Checking');
    expect(runTone({ state: 'running', outcome: null })).toBe('going');
    expect(runTone({ state: 'checking', outcome: null })).toBe('going');
  });

  it('says how a finished run ended, in the CLI’s words with a capital', () => {
    for (const [outcome, word] of Object.entries(ENDED)) {
      const said = runWord({ state: 'finished', outcome: outcome as keyof typeof ENDED });
      expect(said.toLowerCase()).toBe(word);
      expect(said.charAt(0)).toBe(said.charAt(0).toUpperCase());
    }
  });

  it('is warm only for a question that still waits on a person', () => {
    const tone = (outcome: keyof typeof ENDED) => runTone({ state: 'finished', outcome });
    const blocked = { state: 'finished', outcome: 'blocked' } as const;
    expect(runTone(blocked, { status: 'blocked' })).toBe('needs');
    expect(runTone(blocked, { status: 'in_progress' })).toBe('quiet');
    expect(tone('blocked')).toBe('quiet');
    expect(tone('review')).toBe('good');
    expect(tone('approved')).toBe('good');
    expect(tone('stopped')).toBe('quiet');
    expect(tone('changes')).toBe('quiet');
    expect(tone('failed')).toBe('bad');
    expect(tone('limit')).toBe('bad');
    expect(tone('crashed')).toBe('bad');
  });

  it('calls a finished run with no outcome crashed', () => {
    expect(runWord({ state: 'finished', outcome: null })).toBe('Crashed');
    expect(runTone({ state: 'finished', outcome: null })).toBe('bad');
  });
});

describe('dollars, duration and runTook', () => {
  it('writes money to the cent', () => {
    expect(dollars(0)).toBe('$0.00');
    expect(dollars(0.4249)).toBe('$0.42');
    expect(dollars(12.5)).toBe('$12.50');
  });

  it('writes a time in seconds, minutes, or hours and minutes', () => {
    expect(duration(0)).toBe('0 s');
    expect(duration(45_400)).toBe('45 s');
    expect(duration(20 * 60_000)).toBe('20 min');
    expect(duration(65 * 60_000)).toBe('1 h 5 min');
    expect(duration(-5)).toBe('0 s');
  });

  it('says how far into a run a line came, as a clock reads', () => {
    const started = '2026-11-02T10:00:00.000Z';
    expect(sinceStart(started, '2026-11-02T10:00:05.400Z')).toBe('0:05');
    expect(sinceStart(started, '2026-11-02T10:12:40.000Z')).toBe('12:40');
    expect(sinceStart(started, '2026-11-02T11:02:03.000Z')).toBe('1:02:03');
    expect(sinceStart(started, '2026-11-02T09:59:59.000Z')).toBe('0:00');
  });

  it('counts a run still going up to now', () => {
    const started = '2026-11-02T10:00:00.000Z';
    expect(runTook({ started, ended: '2026-11-02T10:03:00.000Z' }, 0)).toBe('3 min');
    expect(runTook({ started, ended: null }, Date.parse('2026-11-02T10:00:30.000Z'))).toBe('30 s');
  });
});

describe('askWhat', () => {
  it('shows the command, the file or the address an agent asks to use', () => {
    expect(askWhat({ tool: 'Bash', input: '{"command":"npm test -- refund"}' })).toBe(
      'npm test -- refund',
    );
    expect(askWhat({ tool: 'Edit', input: '{"file_path":"library/pay.ts","old":"a"}' })).toBe(
      'library/pay.ts',
    );
    expect(askWhat({ tool: 'WebFetch', input: '{"url":"https://example.com/spec"}' })).toBe(
      'https://example.com/spec',
    );
  });

  it('shows the input as it came when it names none of those', () => {
    expect(askWhat({ tool: 'Odd', input: '{"query":"x"}' })).toBe('{"query":"x"}');
    expect(askWhat({ tool: 'Odd', input: 'not json at all ' })).toBe('not json at all');
    expect(askWhat({ tool: 'Odd', input: '["a"]' })).toBe('["a"]');
  });

  it('cuts what is too long to judge at a glance', () => {
    const shown = askWhat({ tool: 'Bash', input: JSON.stringify({ command: 'x'.repeat(5000) }) });
    expect(shown).toHaveLength(600);
    expect(shown.endsWith('…')).toBe(true);
  });
});

describe('logEntry', () => {
  it('words each kind of line as `clara logs` does', () => {
    expect(logEntry(line({ type: 'session', id: 's-1', model: 'opus' }))).toEqual({
      kind: 'session',
      label: 'Session',
      text: 's-1, opus',
    });
    expect(logEntry(line({ type: 'text', text: '  Reading the refund code.\n' }))).toEqual({
      kind: 'said',
      label: 'Said',
      text: 'Reading the refund code.',
    });
    expect(logEntry(line({ type: 'tool', name: 'Edit', summary: 'Edit refund.ts' }))).toEqual({
      kind: 'tool',
      label: 'Tool',
      text: 'Edit refund.ts',
    });
    expect(logEntry(line({ type: 'tool', name: 'Edit' })).text).toBe('Edit');
    expect(logEntry(line({ type: 'permission_request', summary: 'git push' })).kind).toBe('asked');
    expect(logEntry(line({ type: 'permission_denied', summary: 'git push' })).kind).toBe('refused');
    expect(logEntry(line({ type: 'usage', turns: 1, cost_usd: 0.05 })).text).toBe('1 turn, $0.05');
    expect(logEntry(line({ type: 'usage' })).text).toBe('Turns not given');
    expect(logEntry(line({ type: 'result', ok: true, text: 'Done.' })).kind).toBe('done');
    expect(logEntry(line({ type: 'result', ok: false, text: 'Gave up.' }))).toMatchObject({
      kind: 'error',
      label: 'Stopped',
    });
    expect(logEntry(line({ type: 'error', message: 'exit 1' })).text).toBe('exit 1');
  });

  it('never drops a kind of line it does not know', () => {
    expect(logEntry(line({ type: 'compaction' }))).toEqual({
      kind: 'other',
      label: 'compaction',
      text: '',
    });
  });

  it('reads a field of the wrong type as nothing, not as text', () => {
    expect(logEntry(line({ type: 'text', text: { html: '<b>' } })).text).toBe('');
    expect(logEntry(line({ type: 'tool', summary: 3 }))).toEqual({
      kind: 'tool',
      label: 'Tool',
      text: '',
    });
  });
});
