/**
 * The Claude Code plugin's session-start hook, `plugin/hooks/session-start.mjs`, as the tests
 * see it. It is a plain script with no types of its own, because it runs before Clara does.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface SessionStartHook {
  /** What the hook asks Clara for, after the command it is given. */
  RESUME: readonly string[];
  /** How long it lets Clara run. */
  LIMIT_MS: number;
  /** The line that makes the session's `clara` commands the agent's. */
  ACTOR_LINE: string;
  rememberActor(env: Record<string, string | undefined>): boolean;
  hasBoard(cwd: string): boolean;
  sessionFolder(input: string): string;
  run(
    command: readonly string[],
    cwd: string,
    limit?: number,
  ): Promise<{ ok: true; out: string } | { ok: false; why: string }>;
}

export const HOOK_PATH = resolve(import.meta.dirname, '../../plugin/hooks/session-start.mjs');

export async function loadHook(): Promise<SessionStartHook> {
  return (await import(pathToFileURL(HOOK_PATH).href)) as SessionStartHook;
}
