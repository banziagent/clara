/**
 * Where Clara keeps what belongs to this machine and not to any repository: trust in a
 * board's commands, the boards it remembers between commands, and the worktrees of runs.
 * Kept apart from all of those so that the `clara` command can find it before it loads any
 * of them.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** `CLARA_HOME`, else `.clara-pm` in the person's home folder. */
export function claraHome(env: Record<string, string | undefined>): string {
  const set = env.CLARA_HOME?.trim();
  return set ? resolve(set) : join(homedir(), '.clara-pm');
}

/**
 * Where Node keeps what it compiles of Clara for the command `argv`, so the next command
 * starts without compiling the library again (D-123), or nothing. It sits beside the boards
 * Clara remembers between commands (D-042), and only once that folder exists, so nobody who
 * never read a board here gets a CLARA_HOME made for them. Never for the demo, which leaves
 * the person's CLARA_HOME as it found it; a command with the word `demo` anywhere in it is
 * simply not sped up.
 */
export function compiledCodeFolder(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  exists: (path: string) => boolean,
): string | undefined {
  if (argv.includes('demo')) return undefined;
  const cache = join(claraHome(env), 'cache');
  return exists(cache) ? join(cache, 'node') : undefined;
}
