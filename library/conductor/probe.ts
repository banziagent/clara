/**
 * Runs a short command and reads what it prints: how an adapter finds out whether its agent
 * is installed and signed in. The arguments are always the adapter's own fixed words, such
 * as `--version`, never text from a ticket or a config.
 */
import { execFile } from 'node:child_process';

export interface ProbeResult {
  /** The exit code; `null` when the command was stopped, such as by the timeout. */
  code: number | null;
  stdout: string;
}

/** `undefined` when the command could not be started at all, such as when it is not installed. */
export type Probe = (
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
) => Promise<ProbeResult | undefined>;

/** How long a probe may take. A CLI that hangs on `--version` counts as not working. */
export const PROBE_TIMEOUT_MS = 10_000;

/** On Windows a command may be a `.cmd` shim, which only a shell can start. */
const WINDOWS = process.platform === 'win32';

/** Quotes a word for cmd.exe when it holds a space. The words are never from a user. */
const forCmd = (word: string): string => (/[\s"]/.test(word) ? `"${word}"` : word);

/**
 * A probe that gives up after `timeoutMs`. Clara's own is `probe`; tests give the fake agent
 * longer, since a full test run can load a machine enough for node to take seconds to start.
 */
export const probeWithin =
  (timeoutMs: number): Probe =>
  (command, args, env) =>
    new Promise((done) => {
      const defined = Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      execFile(
        WINDOWS ? forCmd(command) : command,
        WINDOWS ? args.map(forCmd) : [...args],
        {
          env: defined,
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          shell: WINDOWS,
          encoding: 'utf8',
        },
        (error, stdout) => {
          if (error === null) return done({ code: 0, stdout });
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return done(undefined);
          const code = typeof error.code === 'number' ? error.code : null;
          done({ code, stdout: typeof stdout === 'string' ? stdout : '' });
        },
      );
    });

export const probe: Probe = probeWithin(PROBE_TIMEOUT_MS);
