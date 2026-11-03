/**
 * Stopping what Clara started: a check, a router, an agent. Each runs in a process group of
 * its own (on Windows, a process tree), so stopping it also stops what it started, such as
 * the test runner under `npm test` or the shell commands an agent ran.
 */
import { spawn } from 'node:child_process';

/** Sends `signal` to the process and everything it started. Nothing happens once it ended. */
export function signalTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    // Windows has no process group to signal, and ending the shell leaves what it started
    // running, holding the output open. taskkill ends the whole tree; it has no gentle form
    // that a console program without a window would notice, so every signal ends it.
    spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => {});
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // It has exited already.
  }
}

/** Whether a process with this id is running on this machine. */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, as someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The environment without the variables that are not set. */
export function definedEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
