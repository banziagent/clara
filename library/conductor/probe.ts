/**
 * Runs a short command and reads what it prints: how an adapter finds out whether its agent
 * is installed and signed in. The arguments are always the adapter's own fixed words, such
 * as `--version`, never text from a ticket or a config.
 */
import { execFile } from 'node:child_process';
import { launch } from './launch.js';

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
      // Started as a run starts it (D-114), so a probe finds what a run would start, and an
      // agent that is not there is not there on Windows too, not a shell's complaint.
      const how = launch(command, args, defined);
      execFile(
        how.command,
        how.args,
        {
          env: defined,
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          windowsVerbatimArguments: how.windowsVerbatimArguments === true,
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
