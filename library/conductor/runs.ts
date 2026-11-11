/**
 * Where runs are kept on this machine: in the board's local store (`.clara/.local/runs/`),
 * never committed (D-100). Each run has its record (`<id>.json`), its normalised events, one
 * JSON line each (`<id>.events.jsonl`), and the agent's raw output (`<id>.log`).
 *
 * Everything is masked before it is stored (D15): an agent prints what it reads, and what it
 * reads can hold a token. The values of the environment's secret variables and the shapes of
 * well-known keys are hidden (see `redact.ts`), and the raw log is masked a whole line at a
 * time, so a secret is never split between two writes, and a private key printed over many
 * lines is hidden to its end.
 *
 * A run whose conductor ended without closing it, because Clara crashed or the machine went
 * down, is found by `reconcileRuns` the next time runs start, and closed as `crashed`.
 */
import { isoSeconds } from '../env.js';
import { fail } from '../errors.js';
import {
  liveKey,
  PLAN_RUNS_PREFIX,
  type PlanRunRecord,
  parseRunRecord,
  planRunKey,
  planRunSchema,
  RUNS_PREFIX,
  type RunLogLine,
  type RunRecord,
  runKeys,
  runRecordSchema,
} from '../model/run.js';
import type { LocalStore } from '../storage/types.js';
import type { RunEvent } from './adapter.js';
import { HIDDEN, redact } from './redact.js';

const utf8 = new TextEncoder();

/** A run's raw log stops growing here; a runaway agent cannot fill the disk. */
export const MAX_LOG_BYTES = 20 * 1024 * 1024;
/**
 * A line longer than this is written in pieces of about this size, cut where no token can be
 * (see `cutPoint`), so a secret is never split between two pieces and missed by both.
 */
export const MAX_LINE = 1024 * 1024;
/** How far back from `MAX_LINE` a piece's end looks for a place to cut. */
const CUT_SEARCH = 4096;
/** The characters tokens and keys are made of; a piece is never cut between two of them. */
const TOKEN_CHAR = /[A-Za-z0-9._~+/=-]/;

/** Where to end the next piece of an overlong line: after a character no token holds. */
function cutPoint(text: string): number {
  for (let at = MAX_LINE; at > MAX_LINE - CUT_SEARCH; at -= 1) {
    if (!TOKEN_CHAR.test(text.charAt(at - 1))) return at;
  }
  return MAX_LINE;
}

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

export interface RunStoreOptions {
  /** The environment whose secret variables' values are hidden wherever they show. */
  env?: Record<string, string | undefined>;
  /** Default `MAX_LOG_BYTES`. */
  maxLogBytes?: number;
}

/** Writes a run's raw output as it arrives. */
export interface RunLog {
  /** Adds text; whole lines are masked and stored, the rest waits for its line's end. */
  write(text: string): Promise<void>;
  /** Stores what is left of the last line. */
  end(): Promise<void>;
}

export interface RunList {
  /** Newest first. */
  runs: RunRecord[];
  /** Records that could not be read, by key. They are left alone. */
  unreadable: string[];
}

export interface RunStore {
  /** Writes the record, which must be valid: a bug that would store a bad one throws. */
  save(record: RunRecord): Promise<void>;
  get(id: string): Promise<RunRecord | undefined>;
  list(): Promise<RunList>;
  /** Writes a plan run's record (D-120), which must be valid. */
  savePlanRun(record: PlanRunRecord): Promise<void>;
  getPlanRun(id: string): Promise<PlanRunRecord | undefined>;
  /** Every plan run that can be read, newest first. */
  planRuns(): Promise<PlanRunRecord[]>;
  /**
   * What every run on this machine spent and may still spend, plan runs with work and review
   * runs, for `dailySpend`.
   */
  spending(): Promise<Spending[]>;
  /** Adds one of the run's events, masked. */
  addEvent(id: string, attempt: number, event: RunEvent, at: Date): Promise<void>;
  events(id: string): Promise<RunLogLine[]>;
  /** A writer for the run's raw output. */
  log(id: string): RunLog;
  readLog(id: string): Promise<string>;
  /** Asks the process running the run to stop it, from another terminal. */
  requestStop(id: string, request: StopRequest): Promise<void>;
  /** The request to stop the run, if there is one. */
  stopRequest(id: string): Promise<StopRequest | undefined>;
  /**
   * Gives the ticket to the run, unless a live run has it: then returns that run's id. Only
   * one process can win, however many try at once.
   */
  take(
    ticket: string,
    holder: SlotHolder,
    isAlive: (pid: number) => boolean,
  ): Promise<string | undefined>;
  /** Gives the ticket back, when the run still has it, and forgets any request to stop it. */
  release(ticket: string, id: string): Promise<void>;
  /** The run that has the ticket, if one does. It may have ended without giving it back. */
  holder(ticket: string): Promise<SlotHolder | undefined>;
}

/**
 * The run that holds a ticket, and the process running it. The slot says where the process
 * is, so a run is known to be live before its record is written.
 */
export interface SlotHolder {
  run: string;
  host: string;
  pid: number;
}

function parseHolder(text: string): SlotHolder | undefined {
  try {
    const value = JSON.parse(text) as Partial<SlotHolder>;
    if (typeof value.run !== 'string' || typeof value.host !== 'string') return undefined;
    if (typeof value.pid !== 'number') return undefined;
    return { run: value.run, host: value.host, pid: value.pid };
  } catch {
    return undefined;
  }
}

function parsePlanRun(text: string): PlanRunRecord | undefined {
  try {
    const parsed = planRunSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Who asked for a run to stop, and when. */
export interface StopRequest {
  by: string;
  at: string;
}

/** A size for a person: `20 MB`, `64 KB`, `30 bytes`. */
function size(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

/** Every string in `value`, at any depth, passed through `mask`. */
export function maskDeep(value: unknown, mask: (text: string) => string): unknown {
  if (typeof value === 'string') return mask(value);
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, mask));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskDeep(item, mask)]),
    );
  }
  return value;
}

export function runStore(local: LocalStore, options: RunStoreOptions = {}): RunStore {
  const env = options.env ?? {};
  const mask = (text: string) => redact(text, env);
  const maxLogBytes = options.maxLogBytes ?? MAX_LOG_BYTES;

  const store: RunStore = {
    async save(record) {
      const valid = runRecordSchema.parse(record);
      await local.set(runKeys(valid.id).record, `${JSON.stringify(valid, null, 2)}\n`);
    },

    async get(id) {
      const text = await local.get(runKeys(id).record);
      return text === null ? undefined : parseRunRecord(text);
    },

    async list() {
      const keys = (await local.keys(RUNS_PREFIX)).filter((key) => key.endsWith('.json'));
      const runs: RunRecord[] = [];
      const unreadable: string[] = [];
      for (const key of keys) {
        const text = await local.get(key);
        const record = text === null ? undefined : parseRunRecord(text);
        if (record === undefined || runKeys(record.id).record !== key) unreadable.push(key);
        else runs.push(record);
      }
      // Ids are ULIDs: in order of time as text.
      runs.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return { runs, unreadable };
    },

    async savePlanRun(record) {
      const valid = planRunSchema.parse(record);
      await local.set(planRunKey(valid.id), `${JSON.stringify(valid, null, 2)}\n`);
    },

    async getPlanRun(id) {
      const text = await local.get(planRunKey(id));
      return text === null ? undefined : parsePlanRun(text);
    },

    async planRuns() {
      const found: PlanRunRecord[] = [];
      for (const key of await local.keys(PLAN_RUNS_PREFIX)) {
        if (!key.endsWith('.json')) continue;
        const text = await local.get(key);
        const record = text === null ? undefined : parsePlanRun(text);
        if (record !== undefined && planRunKey(record.id) === key) found.push(record);
      }
      return found.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    },

    async spending() {
      return [...(await store.list()).runs, ...(await store.planRuns())];
    },

    async addEvent(id, attempt, event, at) {
      const line: RunLogLine = {
        ts: isoSeconds(at),
        attempt,
        event: maskDeep(event, mask) as RunLogLine['event'],
      };
      await local.append(runKeys(id).events, `${JSON.stringify(line)}\n`);
    },

    async events(id) {
      const text = (await local.get(runKeys(id).events)) ?? '';
      const lines: RunLogLine[] = [];
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue;
        try {
          const parsed = JSON.parse(line) as RunLogLine;
          if (typeof parsed?.event?.type === 'string') lines.push(parsed);
        } catch {
          // A line cut short by a crash is passed over; the ones around it still read.
        }
      }
      return lines;
    },

    log(id) {
      const key = runKeys(id).log;
      let pending = '';
      let inKey = false;
      let written = 0;
      let full = false;
      let queue: Promise<void> = Promise.resolve();

      const store = (line: string) => {
        if (full) return;
        let shown: string;
        if (inKey) {
          // Inside a private key printed over many lines: nothing of it is kept.
          const end = KEY_END.exec(line);
          if (end === null) return;
          inKey = false;
          shown = `${HIDDEN}${mask(line.slice(end.index + end[0].length))}`;
        } else {
          shown = mask(line);
          const begin = KEY_BEGIN.exec(line);
          if (begin !== null && !KEY_END.test(line.slice(begin.index))) inKey = true;
        }
        const text = `${shown}\n`;
        const bytes = utf8.encode(text).length;
        if (written + bytes > maxLogBytes) {
          full = true;
          const note = `[Clara stopped keeping this log here: it reached its limit of ${size(maxLogBytes)}.]\n`;
          queue = queue.then(() => local.append(key, note));
          return;
        }
        written += bytes;
        queue = queue.then(() => local.append(key, text));
      };

      return {
        write(text) {
          pending += text;
          let newline = pending.indexOf('\n');
          while (newline >= 0) {
            store(pending.slice(0, newline).replace(/\r$/, ''));
            pending = pending.slice(newline + 1);
            newline = pending.indexOf('\n');
          }
          while (pending.length > MAX_LINE) {
            const at = cutPoint(pending);
            store(pending.slice(0, at));
            pending = pending.slice(at);
          }
          return queue;
        },
        end() {
          if (pending !== '') store(pending);
          pending = '';
          return queue;
        },
      };
    },

    async readLog(id) {
      return (await local.get(runKeys(id).log)) ?? '';
    },

    async requestStop(id, request) {
      await local.set(runKeys(id).stop, `${JSON.stringify(request)}\n`);
    },

    async stopRequest(id) {
      const text = await local.get(runKeys(id).stop);
      if (text === null) return undefined;
      try {
        const value = JSON.parse(text) as Partial<StopRequest>;
        return {
          by: typeof value.by === 'string' ? value.by : 'someone',
          at: typeof value.at === 'string' ? value.at : '',
        };
      } catch {
        // Half written, or written by hand: a request all the same.
        return { by: 'someone', at: '' };
      }
    },

    async take(ticket, holder, isAlive) {
      const key = liveKey(ticket);
      const mine = JSON.stringify(holder);
      // Another process can change the key between the read and the swap; each round either
      // wins, finds a live run, or sees what changed and looks again.
      for (let round = 0; round < 5; round += 1) {
        const held = await local.get(key);
        const other = held === null ? undefined : parseHolder(held);
        if (other !== undefined && other.run !== holder.run) {
          const text = await local.get(runKeys(other.run).record);
          const record = text === null ? undefined : parseRunRecord(text);
          // A run on another machine sharing the folder is left alone: its process cannot be
          // seen from here. A run whose record says it ended has let the ticket go.
          const ended = record?.state === 'finished';
          if (!ended && (other.host !== holder.host || isAlive(other.pid))) return other.run;
        }
        if (await local.swap(key, held, mine)) return undefined;
      }
      const held = await local.get(key);
      return held === null ? undefined : (parseHolder(held)?.run ?? 'another run');
    },

    async holder(ticket) {
      const held = await local.get(liveKey(ticket));
      return held === null ? undefined : parseHolder(held);
    },

    async release(ticket, id) {
      const key = liveKey(ticket);
      const held = await local.get(key);
      if (held !== null && parseHolder(held)?.run === id) await local.swap(key, held, null);
      await local.set(runKeys(id).stop, null);
    },
  };
  return store;
}

// ------------------------------------------------------------------------------------------
// Spending over a day

/** The window the daily ceiling covers: the last 24 hours, the same wherever the machine is. */
export const DAY_MS = 24 * 60 * 60 * 1000;

export interface DailySpend {
  /** `conductor.daily_budget_usd`. */
  ceiling: number;
  /** What runs that ended in the last 24 hours spent. */
  spent: number;
  /** What the runs still going may spend: each one's limit, or what it spent if more. */
  reserved: number;
  /** What a new run may spend: never below 0. */
  left: number;
  /**
   * When enough of the spending ages out of the window for a run to start again, if no run
   * is going; `null` when there is room now, or when it waits on runs still going.
   */
  frees: string | null;
}

const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Refuses a new run with DAILY_LIMIT when the day's ceiling leaves it less than a cent. */
export function mustHaveDayLeft(day: DailySpend): void {
  if (day.left >= 0.01) return;
  const when =
    day.frees !== null
      ? `New runs can start from ${day.frees}, as that spending ages out of the last 24 hours`
      : 'New runs can start as the runs going now end';
  throw fail(
    'DAILY_LIMIT',
    `Agents on this machine have spent $${day.spent.toFixed(2)} in the last 24 hours${day.reserved > 0 ? `, and the runs going may spend $${day.reserved.toFixed(2)} more` : ''}: the ceiling is $${day.ceiling.toFixed(2)} a day.`,
    `${when}, or raise conductor.daily_budget_usd in .clara/config.json.`,
    { spent: day.spent, reserved: day.reserved, ceiling: day.ceiling, frees: day.frees },
  );
}

/** What `dailySpend` reads of a run: a work, review or plan run alike. */
export type Spending = Pick<RunRecord, 'state' | 'started' | 'ended' | 'usage' | 'limits'>;

/**
 * What agents spent on this machine in the last 24 hours, against the daily ceiling. A run
 * going reserves its whole spend limit, so runs started at once can never pass the ceiling
 * together; once it ends, only what it spent counts.
 */
export function dailySpend(runs: readonly Spending[], now: Date, ceiling: number): DailySpend {
  const from = now.getTime() - DAY_MS;
  let spent = 0;
  let reserved = 0;
  const ended: { at: number; cost: number }[] = [];
  for (const run of runs) {
    if (run.state !== 'finished') {
      reserved += Math.max(run.limits.max_budget_usd, run.usage.cost_usd);
      continue;
    }
    const at = Date.parse(run.ended ?? run.started);
    if (Number.isNaN(at) || at < from || run.usage.cost_usd <= 0) continue;
    spent += run.usage.cost_usd;
    ended.push({ at, cost: run.usage.cost_usd });
  }
  const left = Math.max(0, cents(ceiling - spent - reserved));
  let frees: string | null = null;
  if (left < 0.01 && reserved < ceiling) {
    // Oldest first: the moment what is still counted leaves room for a cent.
    let counted = spent;
    for (const item of ended.sort((a, b) => a.at - b.at)) {
      counted -= item.cost;
      if (cents(ceiling - counted - reserved) >= 0.01) {
        frees = new Date(item.at + DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
        break;
      }
    }
  }
  return { ceiling, spent: cents(spent), reserved: cents(reserved), left, frees };
}

// ------------------------------------------------------------------------------------------
// Runs a crash left behind
// ------------------------------------------------------------------------------------------

export interface ReconcileOptions {
  /** This machine's name, as runs record it. Runs another machine started are left alone. */
  host: string;
  /** Whether a process is running. */
  isAlive: (pid: number) => boolean;
  now: Date;
}

/** Whether a run is going without anyone looking after it. */
function orphaned(run: RunRecord, options: ReconcileOptions): boolean {
  if (run.state !== 'running' && run.state !== 'checking') return false;
  if (run.host !== options.host) return false;
  return !options.isAlive(run.conductor_pid);
}

/**
 * Closes every run on this machine whose conductor is gone, as `crashed`, and returns them, so
 * the caller can say so on the board. Its agent is not stopped: after a restart its process
 * id may belong to something else, so the reason names it for a person to look at instead.
 */
export async function reconcileRuns(
  store: RunStore,
  options: ReconcileOptions,
): Promise<RunRecord[]> {
  const closed: RunRecord[] = [];
  const at = isoSeconds(options.now);
  for (const run of (await store.list()).runs) {
    if (!orphaned(run, options)) continue;
    const agent =
      run.agent_pid !== null && options.isAlive(run.agent_pid)
        ? ` Its agent may still be running as process ${run.agent_pid}.`
        : '';
    const next: RunRecord = {
      ...run,
      state: 'finished',
      outcome: 'crashed',
      reason: `Clara stopped while the run was ${run.state === 'checking' ? 'running its checks' : 'going'}, so how the work went is not known.${agent}`,
      ended: at,
      agent_pid: null,
      attempts: run.attempts.map((attempt) =>
        attempt.ended === null ? { ...attempt, ended: at } : attempt,
      ),
    };
    await store.save(next);
    closed.push(next);
  }
  // A plan run has no ticket to say so on; closing it frees what it held of the day's ceiling.
  for (const run of await store.planRuns()) {
    if (run.state === 'finished' || run.host !== options.host) continue;
    if (options.isAlive(run.conductor_pid)) continue;
    await store.savePlanRun({
      ...run,
      state: 'finished',
      outcome: 'crashed',
      reason: 'Clara stopped while the plan run was going, so it proposed nothing Clara saw.',
      ended: at,
      agent_pid: null,
    });
  }
  return closed;
}
