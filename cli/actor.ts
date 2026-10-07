/**
 * Who is running the command. In order: `--as`, then `CLARA_ACTOR` (the conductor sets it
 * for the agents it starts), then the git user name of the repository made into a board
 * name, then the login name of the machine (D-054).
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

/**
 * The actor named by `--as` or `CLARA_ACTOR`, and where it came from. An empty one counts as
 * not given, so `--as ""` falls back to `CLARA_ACTOR` the way an empty `CLARA_ACTOR` falls
 * back to git.
 */
export function namedActor(
  sources: Pick<ActorSources, 'flag' | 'env'>,
): { text: string; from: '--as' | 'CLARA_ACTOR' } | undefined {
  if (sources.flag !== undefined && sources.flag !== '')
    return { text: sources.flag, from: '--as' };
  const env = sources.env.CLARA_ACTOR;
  return env !== undefined && env !== '' ? { text: env, from: 'CLARA_ACTOR' } : undefined;
}

/** The actor, or a usage error that says how to name one. */
export function resolveActor(sources: ActorSources): string {
  const named = namedActor(sources);
  if (named !== undefined) {
    const { text: explicit, from } = named;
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
