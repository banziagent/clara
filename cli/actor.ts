/**
 * Who is running the command. In order: `--as`, then `CLARA_ACTOR` (the conductor sets it
 * for the agents it starts), then the git user name of the repository made into a board
 * name, then the login name of the machine (D-036).
 */
import { fail } from '../library/errors.js';
import { formatActor, tryParseActor } from '../library/model/ids.js';

export interface ActorSources {
  flag?: string | undefined;
  env: Record<string, string | undefined>;
  /** `git config user.name`, or undefined when git or the setting is missing. */
  gitName?: () => string | undefined;
  /** The login name of the machine, or undefined. */
  loginName?: () => string | undefined;
}

/** A name as people write it, made into a board name: `Ada Lovelace` -> `ada-lovelace`. */
export function boardName(text: string): string | undefined {
  const name = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}._-]/gu, '')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 40)
    .replace(/[._-]+$/g, '');
  return tryParseActor(name)?.kind === 'person' ? name : undefined;
}

/** The actor, or a usage error that says how to name one. */
export function resolveActor(sources: ActorSources): string {
  const explicit = sources.flag ?? sources.env.CLARA_ACTOR;
  if (explicit !== undefined && explicit !== '') {
    const from = sources.flag !== undefined ? '--as' : 'CLARA_ACTOR';
    const actor = tryParseActor(explicit);
    if (actor === undefined || actor.kind === 'system') {
      throw fail(
        'INVALID_INPUT',
        `${from} "${explicit}" is not a valid actor.`,
        'Use a person\'s name without spaces, such as "sherwin", or "agent:<name>" such as "agent:claude".',
      );
    }
    return formatActor(actor);
  }
  for (const source of [sources.gitName, sources.loginName]) {
    const raw = source?.();
    const name = raw === undefined ? undefined : boardName(raw);
    if (name !== undefined) return name;
  }
  throw fail(
    'INVALID_INPUT',
    'Clara cannot tell who you are.',
    'Pass --as <name>, set CLARA_ACTOR, or set your name with `git config user.name`.',
  );
}
