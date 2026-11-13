/**
 * One call of an agent (D8): the process an adapter described, started in a process group of
 * its own, what it prints read line by line into events and masked, and stopped when its time
 * is up or a person asks. A work run and a review run call their agents the same way.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { RunRecord } from '../model/run.js';
import type { LineParser, RunEvent, SpawnSpec } from './adapter.js';
import { tailOf } from './gates.js';
import { type Launch, launch } from './launch.js';
import { definedEnv, signalTree } from './process.js';
import { maskDeep, type RunStore } from './runs.js';
import { worktreesOf } from './worktree.js';

/** How long a stopped agent gets to end before the next, harder signal. */
export const STOP_GRACE_MS = 5_000;
/** How often a run looks for a request to stop it, made from another terminal. */
export const STOP_POLL_MS = 500;

/** How long to wait for an agent's last output once it has ended. */
const DRAIN_MS = 2_000;
/** Characters of an agent's standard error kept for the reason a run crashed. */
const STDERR_KEPT = 4_000;

/** The folder of one session's adapter files: `CLARA_HOME/scratch/<repo>-<digest>/<session>`. */
export function scratchFolder(home: string, root: string, session: string): string {
  // A session id an agent reported is never trusted as a path.
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(session)
    ? session
    : createHash('sha256').update(session).digest('hex').slice(0, 32);
  return join(home, 'scratch', basename(worktreesOf(home, root)), name);
}

/** A text cut to a length a field takes. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export interface CallOutcome {
  exitCode: number | null;
  /** Why Clara stopped it, when it did. */
  stoppedFor?: 'time' | 'person';
  /** Set when it could not be started. */
  startError?: NodeJS.ErrnoException;
  result?: Extract<RunEvent, { type: 'result' }>;
  /** The last usage it reported in this call. */
  usage?: Extract<RunEvent, { type: 'usage' }>;
  session?: string;
  /** The end of what it printed on standard error, masked. */
  stderr: string;
}

export interface CallOptions {
  spec: SpawnSpec;
  parse: LineParser;
  env: Readonly<Record<string, string | undefined>>;
  mask: (text: string) => string;
  /** Takes each event, masked. */
  onEvent(event: RunEvent): void;
  /** Takes the agent's raw output. */
  onOutput(text: string): void;
  onStart(pid: number): void;
  /** When the run's time is up, in `Date.now()` terms. */
  deadline: number;
  signal?: AbortSignal;
  graceMs: number;
}

/** Starts the agent, reads what it prints, and ends when it does or is stopped. Never throws. */
export function callAgent(options: CallOptions): Promise<CallOutcome> {
  const { spec } = options;
  for (const file of spec.files) {
    fs.mkdirSync(dirname(file.path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file.path, file.content, { mode: 0o600 });
  }
  const removeFiles = () => {
    for (const file of spec.files) fs.rmSync(file.path, { force: true });
  };

  const env = definedEnv({ ...options.env, ...spec.env });
  let how: Launch;
  try {
    how = launch(spec.command, spec.args, env);
  } catch (error) {
    // A word Windows cannot pass to the agent's script: the agent is not started at all.
    removeFiles();
    return Promise.resolve({
      exitCode: null,
      startError: error as NodeJS.ErrnoException,
      stderr: '',
    });
  }

  return new Promise<CallOutcome>((resolve) => {
    const outcome: CallOutcome = { exitCode: null, stderr: '' };
    let buffered = '';
    let stderr = '';
    let settled = false;
    let exited = false;
    /** Clara ended it rather than asked it to end, so its exit code is not its own. */
    let forced = false;
    const timers: NodeJS.Timeout[] = [];

    const emit = (events: readonly RunEvent[]) => {
      for (const raw of events) {
        const event = maskDeep(raw, options.mask) as RunEvent;
        if (event.type === 'session') outcome.session = event.id;
        if (event.type === 'usage') outcome.usage = event;
        if (event.type === 'result') outcome.result = event;
        options.onEvent(event);
      }
    };
    const take = (line: string) => emit(options.parse(line));

    const child = spawn(how.command, how.args, {
      cwd: spec.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
      windowsVerbatimArguments: how.windowsVerbatimArguments === true,
    });

    const settle = () => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (buffered !== '') take(buffered);
      buffered = '';
      outcome.stderr = options.mask(tailOf(stderr, STDERR_KEPT));
      if (
        options.parse.end !== undefined &&
        outcome.startError === undefined &&
        outcome.stoppedFor === undefined
      ) {
        emit(options.parse.end(outcome.exitCode, outcome.stderr));
      }
      removeFiles();
      resolve(outcome);
    };

    const stop = (why: 'time' | 'person') => {
      if (exited || outcome.stoppedFor !== undefined) return;
      outcome.stoppedFor = why;
      // On Windows every signal ends the tree at once, and the agent's exit code is taskkill's.
      forced = process.platform === 'win32';
      signalTree(child.pid, 'SIGINT');
      timers.push(
        setTimeout(() => {
          signalTree(child.pid, 'SIGTERM');
          timers.push(
            setTimeout(() => {
              forced = true;
              signalTree(child.pid, 'SIGKILL');
            }, options.graceMs),
          );
        }, options.graceMs),
      );
    };
    const onAbort = () => stop('person');

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (child.pid === undefined) {
        outcome.startError = error;
        settle();
      }
    });
    if (child.pid === undefined) return;
    options.onStart(child.pid);

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      options.onOutput(text);
      buffered += text;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) take(line);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2 * STDERR_KEPT);
    });
    child.on('exit', (code) => {
      exited = true;
      outcome.exitCode = forced ? null : code;
      // Something the agent started may hold its output open after it ends: it is stopped
      // with the rest of the agent's process group, and the run stops waiting for it.
      timers.push(
        setTimeout(() => {
          signalTree(child.pid, 'SIGKILL');
          child.stdout.destroy();
          child.stderr.destroy();
          settle();
        }, DRAIN_MS),
      );
    });
    child.on('close', (code) => {
      exited = true;
      if (outcome.exitCode === null && !forced) outcome.exitCode = code;
      settle();
    });

    timers.push(setTimeout(() => stop('time'), Math.max(0, options.deadline - Date.now())));
    if (options.signal?.aborted === true) stop('person');
    else options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdin.on('error', () => {});
    child.stdin.end(spec.stdin);
  });
}

/**
 * The run's record after one call of its agent: the attempt ended, and the call's events,
 * tokens, turns and spend added. Some agents report the whole session's spend, resumes
 * included; this call's share is what it adds to the last total.
 */
export function afterCall(
  record: RunRecord,
  outcome: CallOutcome,
  call: { events: number; session: string; ended: string },
): RunRecord {
  const usage = outcome.usage;
  let cost = 0;
  let sessionCost = record.session_cost_usd;
  if (usage?.cost_usd !== null && usage?.cost_usd !== undefined) {
    cost = usage.cumulative ? Math.max(0, usage.cost_usd - sessionCost) : usage.cost_usd;
    sessionCost = usage.cumulative ? usage.cost_usd : sessionCost + usage.cost_usd;
  }
  const attempts = record.attempts.slice(0, -1);
  const attempt = record.attempts.at(-1) as RunRecord['attempts'][number];
  return {
    ...record,
    session: outcome.startError === undefined ? call.session : record.session,
    agent_pid: null,
    events: record.events + call.events,
    session_cost_usd: sessionCost,
    usage: {
      cost_usd: Math.round((record.usage.cost_usd + cost) * 1_000_000) / 1_000_000,
      input_tokens: record.usage.input_tokens + (usage?.input_tokens ?? 0),
      output_tokens: record.usage.output_tokens + (usage?.output_tokens ?? 0),
      turns: record.usage.turns + (usage?.turns ?? 0),
    },
    attempts: [
      ...attempts,
      {
        ...attempt,
        ended: call.ended,
        exit_code: outcome.exitCode,
        cost_usd: Math.round(cost * 1_000_000) / 1_000_000,
      },
    ],
  };
}

/** Whether a run was asked to stop, and by whom. */
export interface StopWatch {
  signal: AbortSignal;
  /** One sentence for the run's reason: who stopped it. */
  why(): string;
  /** Stops watching. */
  close(): void;
}

/**
 * Watches for a stop: Ctrl-C in the terminal that started the run (`signal`), or `clara stop`
 * from another, which leaves a request in the run store that this looks for every `pollMs`.
 */
export function watchForStop(options: {
  store: RunStore;
  run: string;
  /** Who started the run, who a stop from its own terminal comes from. */
  by: string;
  signal?: AbortSignal;
  pollMs: number;
}): StopWatch {
  const stopper = new AbortController();
  let why = `${options.by} stopped the run.`;
  const onAbort = () => stopper.abort();
  if (options.signal?.aborted === true) stopper.abort();
  else options.signal?.addEventListener('abort', onAbort, { once: true });
  let looking = false;
  const poll = setInterval(() => {
    if (looking || stopper.signal.aborted) return;
    looking = true;
    void options.store
      .stopRequest(options.run)
      .then((request) => {
        if (request === undefined || stopper.signal.aborted) return;
        why = `${request.by} asked for the run to stop.`;
        stopper.abort();
      })
      .catch(() => undefined)
      .finally(() => {
        looking = false;
      });
  }, options.pollMs);
  poll.unref?.();
  return {
    signal: stopper.signal,
    why: () => why,
    close() {
      clearInterval(poll);
      options.signal?.removeEventListener('abort', onAbort);
    },
  };
}
