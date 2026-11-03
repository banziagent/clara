/**
 * Trust in the commands a repository's board asks Clara to run: its checks, its setup
 * commands, its router and the commands of its custom agents. A cloned repository is written by someone else, so none of them runs until a
 * person on this machine has read them and said yes. The answer is kept per repository in
 * `CLARA_HOME/trust.json`, together with a digest of the commands, so a change to any of
 * them, by a pull or by hand, asks again.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { AgentProfile, Config } from '../model/types.js';

/** One command from the board's config that Clara would run on this machine. */
export interface TrustedCommand {
  kind: 'check' | 'setup' | 'router' | 'agent';
  /**
   * The check's name, the setup command's place in the list, `command` for the router, or
   * the agent's name.
   */
  name: string;
  run: string;
}

export interface TrustRecord {
  digest: string;
  commands: TrustedCommand[];
  /** When a person said yes, in ISO 8601. */
  trusted_at: string;
}

interface TrustFile {
  version: 1;
  repos: Record<string, TrustRecord>;
}

/** Where Clara keeps what belongs to this machine and not to any repository. */
export function claraHome(env: Record<string, string | undefined>): string {
  const set = env.CLARA_HOME?.trim();
  return set ? resolve(set) : join(homedir(), '.clara-pm');
}

/** The parts of a config that hold commands. */
export type TrustConfig = Pick<Config, 'checks' | 'conductor' | 'router'>;

/** The adapter whose agents run a command from their profile. */
export const CUSTOM_ADAPTER = 'custom';

/**
 * Every command of the board that needs trust before it runs, in a fixed order. `agents` are
 * the board's profiles: a custom agent's command runs like a check.
 */
export function commandsToTrust(
  config: TrustConfig,
  agents: Iterable<Pick<AgentProfile, 'name' | 'adapter' | 'command'>>,
): TrustedCommand[] {
  const router = config.router.command;
  const custom = [...agents]
    .filter((agent) => agent.adapter === CUSTOM_ADAPTER && agent.command !== undefined)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(
      (agent): TrustedCommand => ({
        kind: 'agent',
        name: agent.name,
        run: agent.command as string,
      }),
    );
  return [
    ...config.checks.map(
      (check): TrustedCommand => ({ kind: 'check', name: check.name, run: check.run }),
    ),
    ...config.conductor.setup.map(
      (run, index): TrustedCommand => ({ kind: 'setup', name: String(index + 1), run }),
    ),
    // Left out when unset, so a board without a router keeps the digest it was trusted with.
    ...(router === null ? [] : [{ kind: 'router', name: 'command', run: router } as const]),
    // Likewise left out when there are none.
    ...custom,
  ];
}

export function trustDigest(commands: readonly TrustedCommand[]): string {
  const canonical = JSON.stringify(commands.map(({ kind, name, run }) => [kind, name, run]));
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * The repository as trust knows it: its real path, so a link to it is the same repository.
 * The system's own answer, which on Windows also spells out short names such as `RUNNER~1`
 * the way git writes them, so a worktree finds the trust its main checkout was given.
 */
function repoKey(root: string): string {
  try {
    return fs.realpathSync.native(root);
  } catch {
    return resolve(root);
  }
}

function isRecord(value: unknown): value is TrustRecord {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Partial<TrustRecord>;
  return (
    typeof record.digest === 'string' &&
    typeof record.trusted_at === 'string' &&
    Array.isArray(record.commands)
  );
}

export interface TrustStore {
  /** Where the answers are kept. */
  readonly path: string;
  /** What a person trusted for the repository at `root`, if anything. */
  record(root: string): TrustRecord | undefined;
  /** True when a person trusted exactly these commands for the repository at `root`. */
  isTrusted(root: string, commands: readonly TrustedCommand[]): boolean;
  grant(root: string, commands: readonly TrustedCommand[], at: Date): TrustRecord;
  /** Forgets the answer for `root`. True when there was one. */
  revoke(root: string): boolean;
}

/** The answers kept in `home`. A file that cannot be read counts as no answers at all. */
export function trustStore(home: string): TrustStore {
  const path = join(home, 'trust.json');

  const load = (): TrustFile => {
    try {
      const value = JSON.parse(fs.readFileSync(path, 'utf8')) as Partial<TrustFile>;
      if (value.version === 1 && value.repos !== null && typeof value.repos === 'object') {
        const repos: Record<string, TrustRecord> = {};
        for (const [key, record] of Object.entries(value.repos)) {
          if (isRecord(record)) repos[key] = record;
        }
        return { version: 1, repos };
      }
    } catch {
      // Missing or damaged: nothing is trusted, which is the safe way to be wrong.
    }
    return { version: 1, repos: {} };
  };

  const save = (file: TrustFile): void => {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, path);
  };

  return {
    path,
    record(root) {
      return load().repos[repoKey(root)];
    },
    isTrusted(root, commands) {
      return load().repos[repoKey(root)]?.digest === trustDigest(commands);
    },
    grant(root, commands, at) {
      const file = load();
      const record: TrustRecord = {
        digest: trustDigest(commands),
        commands: commands.map(({ kind, name, run }) => ({ kind, name, run })),
        trusted_at: at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
      file.repos[repoKey(root)] = record;
      save(file);
      return record;
    },
    revoke(root) {
      const file = load();
      const key = repoKey(root);
      if (file.repos[key] === undefined) return false;
      delete file.repos[key];
      save(file);
      return true;
    },
  };
}
