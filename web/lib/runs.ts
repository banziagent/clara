/**
 * How the page says what a run is doing and did (D8): the same words as `clara runs` and
 * `clara logs`, in sentence case, from the run's record and its event log. Everything an
 * agent wrote is returned as text for the view to show as text, never as markup.
 */
import { ENDED, outcomeTone } from '../../library/model/outcomes.js';
import type { Ask, Run, RunLogLine } from '../client/types.js';

/**
 * A run's tone, for its icon and colour (docs/DESIGN.md, "Runs"): going, handed in or
 * approved, waiting on a person, ended for a reason no one needs to act on, or gone wrong.
 */
export type RunTone = 'going' | 'good' | 'needs' | 'quiet' | 'bad';

/** What a run is doing, or how it ended, as a capitalised word or two. */
export function runWord(run: Pick<Run, 'state' | 'outcome'>): string {
  if (run.state === 'running') return 'Running';
  if (run.state === 'checking') return 'Checking';
  const word = ENDED[run.outcome ?? 'crashed'];
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

export function runTone(run: Pick<Run, 'state' | 'outcome'>, ticket?: { status: string }): RunTone {
  if (run.state !== 'finished') return 'going';
  const outcome = run.outcome ?? 'crashed';
  // A blocked run's question waits on a person while its ticket is still blocked; once it is
  // answered the run is history, and the warm colour means only what needs someone now.
  if (outcome === 'blocked') return ticket?.status === 'blocked' ? 'needs' : 'quiet';
  const tone = outcomeTone(outcome);
  return tone === 'good' ? 'good' : tone === 'wait' ? 'quiet' : 'bad';
}

/** `$0.42` */
export function dollars(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** How long something took, from a number of milliseconds: `45 s`, `20 min`, `1 h 5 min`. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * How far into a run something happened, as a clock reads: `0:05`, `12:40`, `1:02:03`. A log
 * line's offset from the start says more than "1 min ago" said of every line.
 */
export function sinceStart(started: string, ts: string): string {
  const total = Math.max(0, Math.floor((Date.parse(ts) - Date.parse(started)) / 1000));
  const seconds = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours === 0
    ? `${minutes}:${seconds}`
    : `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
}

/** How long a run took, or has taken so far. */
export function runTook(run: Pick<Run, 'started' | 'ended'>, now: number): string {
  const end = run.ended === null ? now : Date.parse(run.ended);
  return duration(end - Date.parse(run.started));
}

/** The longest an asked-for action is shown before it is cut. */
const ASK_SHOWN = 600;

/**
 * What an agent asks leave to do, in a line a person can judge: the command for a shell, the
 * file for an edit, the address for a fetch, or else the input as it came.
 */
export function askWhat(ask: Pick<Ask, 'tool' | 'input'>): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(ask.input);
  } catch {
    parsed = undefined;
  }
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const fields = parsed as Record<string, unknown>;
    for (const key of ['command', 'file_path', 'path', 'url', 'pattern']) {
      const value = fields[key];
      if (typeof value === 'string' && value.trim() !== '') return cut(value.trim());
    }
  }
  return cut(ask.input.trim());
}

function cut(text: string): string {
  return text.length <= ASK_SHOWN ? text : `${text.slice(0, ASK_SHOWN - 1)}…`;
}

/** One line of a run's log as the page shows it: a word for its kind, and its text. */
export interface LogEntry {
  kind: 'session' | 'said' | 'tool' | 'asked' | 'refused' | 'usage' | 'done' | 'error' | 'other';
  label: string;
  text: string;
}

/** A line of the log as words, as `clara logs` prints it. Nothing is ever dropped. */
export function logEntry(line: RunLogLine): LogEntry {
  const event = line.event;
  const text = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  switch (event.type) {
    case 'session': {
      const model = text('model');
      return {
        kind: 'session',
        label: 'Session',
        text: `${text('id')}${model === '' ? '' : `, ${model}`}`,
      };
    }
    case 'text':
      return { kind: 'said', label: 'Said', text: text('text').trim() };
    case 'tool':
      // The summary starts with the tool's name, as `clara logs` prints it.
      return { kind: 'tool', label: 'Tool', text: text('summary') || text('name') };
    case 'permission_request':
      return { kind: 'asked', label: 'Asked', text: text('summary') };
    case 'permission_denied':
      return { kind: 'refused', label: 'Refused', text: text('summary') };
    case 'usage': {
      const turns = typeof event.turns === 'number' ? event.turns : undefined;
      const cost = typeof event.cost_usd === 'number' ? dollars(event.cost_usd) : undefined;
      const parts = [
        turns === undefined ? 'Turns not given' : `${turns} ${turns === 1 ? 'turn' : 'turns'}`,
        ...(cost === undefined ? [] : [cost]),
      ];
      return { kind: 'usage', label: 'Spent', text: parts.join(', ') };
    }
    case 'result':
      return {
        kind: event.ok === true ? 'done' : 'error',
        label: event.ok === true ? 'Done' : 'Stopped',
        text: text('text').trim(),
      };
    case 'error':
      return { kind: 'error', label: 'Error', text: text('message') };
    default:
      // A kind of event a newer Clara wrote: shown by its name, never dropped.
      return { kind: 'other', label: event.type, text: '' };
  }
}
