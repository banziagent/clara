/**
 * Runs the board's checks, the gates work must pass before it is reviewed. Each check is a
 * shell command from the board's config, so callers make sure a person trusted it first
 * (see `trust.ts`). Checks run one after another in the checkout given, and every one runs
 * even after one fails, so the result shows everything that is wrong at once.
 */
import { spawn } from 'node:child_process';
import type { Check } from '../model/types.js';
import { redact } from './redact.js';

export interface CheckRun {
  name: string;
  passed: boolean;
  /** The command's exit code, or null when it was stopped or could not start. */
  exit_code: number | null;
  duration_ms: number;
  /** The last lines of its output, with the secrets it could find hidden (see `redact.ts`). */
  tail: string;
}

export interface RunChecksOptions {
  /** The checkout to run them in. */
  cwd: string;
  env: Record<string, string | undefined>;
  /** Called as each check starts and ends, to show progress. */
  onStart?: (check: Check) => void;
  onResult?: (result: CheckRun) => void;
  /** How long a stopped check gets to exit before it is killed. Default 5_000 ms. */
  graceMs?: number;
  /**
   * How long to wait for the last output once a check has ended, while something it started
   * still holds the output open. Default 1_000 ms.
   */
  drainMs?: number;
  /** The clock for durations. Default `Date.now`. */
  now?: () => number;
}

/** Characters of output kept in a result: the end, where test runners print the summary. */
export const TAIL_CHARS = 4000;
/** Output kept while a check runs, so a noisy one cannot fill the memory. */
const KEEP_CHARS = 64 * 1024;

/** The end of `text`, cut at a line break when there is one near the cut. */
export function tailOf(text: string, max = TAIL_CHARS): string {
  const trimmed = text.replace(/\s+$/, '');
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(trimmed.length - max);
  const newline = cut.indexOf('\n');
  return newline >= 0 && newline < 200 ? cut.slice(newline + 1) : cut;
}

/** Said when a check ended but left something running that kept its output open. */
export const LEFT_RUNNING =
  'The check ended, but something it started is still running and holding its output open.';

/** Stops the check and everything it started. */
function stop(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    // Windows has no process group to signal, and ending the shell leaves what it started
    // running, holding the output open. taskkill ends the whole tree.
    spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => {});
    return;
  }
  try {
    // A check runs in a process group of its own, so `npm test` takes its test runner with it.
    process.kill(-pid, signal);
  } catch {
    // It has exited already.
  }
}

function runOne(check: Check, options: RunChecksOptions): Promise<CheckRun> {
  const now = options.now ?? Date.now;
  const started = now();
  const env = Object.fromEntries(
    Object.entries(options.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return new Promise((done) => {
    let output = '';
    let timedOut = false;
    let finished = false;
    const keep = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > KEEP_CHARS * 2) output = output.slice(output.length - KEEP_CHARS);
    };
    const child = spawn(check.run, {
      cwd: options.cwd,
      env,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    let kill: ReturnType<typeof setTimeout> | undefined;
    let drain: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child.pid, 'SIGTERM');
      kill = setTimeout(() => stop(child.pid, 'SIGKILL'), options.graceMs ?? 5_000);
    }, check.timeout_s * 1000);
    const finish = (code: number | null, problem?: string, note?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (kill !== undefined) clearTimeout(kill);
      if (drain !== undefined) clearTimeout(drain);
      let text = output;
      if (timedOut) text += `\nStopped after ${check.timeout_s} s, the timeout of this check.`;
      if (problem !== undefined) text += `\n${problem}`;
      if (note !== undefined) text += `\n${note}`;
      done({
        name: check.name,
        passed: !timedOut && problem === undefined && code === 0,
        exit_code: timedOut ? null : code,
        duration_ms: Math.max(0, Math.round(now() - started)),
        // Hidden before the cut, so a secret the cut would split is still found whole.
        tail: tailOf(redact(text, options.env)),
      });
    };
    child.on('error', (error) => finish(null, `Could not start "${check.run}": ${error.message}`));
    child.on('close', (code) => finish(code));
    // 'close' waits for everything holding the output to let go, and something the check
    // started and left running can hold it for good. Once the check itself has ended, wait a
    // moment for its last output, then stop waiting.
    child.on('exit', (code) => {
      if (finished) return;
      drain = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(code, undefined, LEFT_RUNNING);
      }, options.drainMs ?? 1_000);
    });
  });
}

/** Runs every check in order and returns what each did. */
export async function runChecks(
  checks: readonly Check[],
  options: RunChecksOptions,
): Promise<CheckRun[]> {
  const results: CheckRun[] = [];
  for (const check of checks) {
    options.onStart?.(check);
    const result = await runOne(check, options);
    options.onResult?.(result);
    results.push(result);
  }
  return results;
}
