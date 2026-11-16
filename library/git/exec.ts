/**
 * Running the `git` program for the conductor: fixed arguments, never a shell, never a
 * prompt, and git's own words when it fails.
 */
import { spawnSync } from 'node:child_process';

export interface GitRan {
  ok: boolean;
  /** Git's exit code, or nothing when it could not be started or was stopped. */
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface GitOptions {
  /** Ends git after this long, as for a push to a remote that does not answer. */
  timeout?: number;
  /** The most output read, in bytes; 16 MB when not given. More fails the command. */
  maxBuffer?: number;
  /** Variables added to git's environment, as for the hooks it runs. */
  env?: Record<string, string>;
}

export function runGit(cwd: string, args: readonly string[], options: GitOptions = {}): GitRan {
  const ran = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    // Git asks nothing of a person here: a prompt for a password would hang the command.
    env: { ...process.env, ...options.env, GIT_TERMINAL_PROMPT: '0' },
    ...(options.timeout !== undefined && { timeout: options.timeout }),
  });
  return {
    ok: ran.status === 0,
    status: ran.status,
    stdout: ran.stdout ?? '',
    stderr: (ran.stderr ?? '').trim() || (ran.error?.message ?? ''),
  };
}

/** Git's own words when a command fails, cut to their first lines. */
export function gitSaid(ran: GitRan): string {
  return ran.stderr.split('\n').slice(0, 4).join(' ').trim() || 'git gave no reason';
}
