/**
 * Trust in the commands a repository's board asks Clara to run: its checks, its setup
 * commands, its router and the commands of its custom agents, and the files of the repository
 * an agent Clara starts would load by itself (D-112). A cloned repository is written by
 * someone else, so none of them runs until a person on this machine has read them and said
 * yes. The answer is kept per repository in `CLARA_HOME/trust.json`, with what was trusted,
 * so a change to any of it, by a pull or by hand, asks again.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { webhookLabel } from '../model/notify.js';
import type { AgentProfile, Config } from '../model/types.js';

/**
 * One command from the board's config that Clara would run on this machine, or one file of the
 * repository an agent would load by itself (`file`), with what it holds.
 */
export interface TrustedCommand {
  kind: 'check' | 'setup' | 'router' | 'agent' | 'file' | 'notify';
  /**
   * The check's name, the setup command's place in the list, `command` for the router, the
   * agent's name, the file's path in the repository, or the webhook's place in `notify`.
   */
  name: string;
  /** The command, what the file holds, or where a webhook sends which events and how. */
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

/**
 * The board's webhooks (SPEC D14), as things to trust. A webhook sends what tickets say to an
 * address the repository names, so, like a command, it does nothing until a person here has
 * read where it goes and said yes. The address itself is not kept or shown, as its path is
 * usually its secret: its host and a digest of all of it stand for it, so changing any part
 * asks again. An address read from the environment is named by its variable, which this
 * machine sets.
 */
export function notifyToTrust(config: Pick<Config, 'notify'>): TrustedCommand[] {
  return config.notify.map((target, index): TrustedCommand => {
    const where = target.webhook.startsWith('env:')
      ? target.webhook
      : `${webhookLabel(target.webhook)} (address sha256 ${createHash('sha256').update(target.webhook).digest('hex').slice(0, 16)})`;
    return {
      kind: 'notify',
      name: String(index + 1),
      run: `${where} as ${target.format}, on ${target.on.join(', ')}`,
    };
  });
}

/** The most of a file shown as it is; a longer one, or one that is not text, is shown by its digest. */
const FILE_SHOWN = 64 * 1024;

/** What a file holds, as a person reads it before trusting it. */
function fileHolds(path: string): string {
  const bytes = fs.readFileSync(path);
  if (bytes.length <= FILE_SHOWN && !bytes.includes(0)) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      // Not text: shown by its digest below.
    }
  }
  return `(${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex')})`;
}

/**
 * The files of the checkout at `checkout` that an agent loads by itself, as things to trust,
 * by path. `paths` are relative, with `/`; a folder stands for every file under it. A link is
 * followed, as the agent would follow it, and trusted as where it points together with what
 * it leads to, so changing either asks again. Paths that are not there give nothing.
 */
export function filesToTrust(checkout: string, paths: Iterable<string>): TrustedCommand[] {
  const found = new Map<string, string>();
  // Folders already read, by their real path, so a link back up cannot go round for ever.
  const read = new Set<string>();
  const visit = (path: string): void => {
    const full = join(checkout, ...path.split('/'));
    let link: fs.Stats;
    try {
      link = fs.lstatSync(full);
    } catch {
      return;
    }
    const to = link.isSymbolicLink() ? `(a link to ${fs.readlinkSync(full)})` : undefined;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      found.set(path, `${to ?? ''} which leads nowhere`.trim());
      return;
    }
    if (stat.isDirectory()) {
      const real = fs.realpathSync(full);
      if (read.has(real)) {
        // A path given twice reads nothing new; a link to a folder read already is still a link.
        if (to !== undefined) found.set(path, `${to}, already listed`);
        return;
      }
      read.add(real);
      if (to !== undefined) found.set(path, to);
      for (const name of fs.readdirSync(full)) visit(`${path}/${name}`);
    } else if (stat.isFile()) {
      found.set(path, to === undefined ? fileHolds(full) : `${to}\n${fileHolds(full)}`);
    } else {
      found.set(path, `${to ?? ''} (neither a file nor a folder)`.trim());
    }
  };
  for (const path of new Set([...paths].map((path) => path.replace(/\/+$/, '')))) visit(path);
  return [...found.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name): TrustedCommand => ({ kind: 'file', name, run: found.get(name) as string }));
}

/** The same command or file, holding the same: what trust compares. */
export const sameTrusted = (a: TrustedCommand, b: TrustedCommand): boolean =>
  a.kind === b.kind && a.name === b.name && a.run === b.run;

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

const isItem = (value: unknown): value is TrustedCommand => {
  if (value === null || typeof value !== 'object') return false;
  const item = value as Partial<TrustedCommand>;
  return (
    typeof item.kind === 'string' && typeof item.name === 'string' && typeof item.run === 'string'
  );
};

/** A record as `grant` writes it: anything else, or one whose digest disagrees, is damaged. */
function isRecord(value: unknown): value is TrustRecord {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Partial<TrustRecord>;
  return (
    typeof record.digest === 'string' &&
    typeof record.trusted_at === 'string' &&
    Array.isArray(record.commands) &&
    record.commands.every(isItem) &&
    record.digest === trustDigest(record.commands)
  );
}

export interface TrustStore {
  /** Where the answers are kept. */
  readonly path: string;
  /** What a person trusted for the repository at `root`, if anything. */
  record(root: string): TrustRecord | undefined;
  /**
   * True when a person trusted every one of these for the repository at `root`, each as it is
   * now. Trust given to more covers a part of it: a run asks only for what it uses.
   */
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
      const record = load().repos[repoKey(root)];
      if (record === undefined) return false;
      return commands.every((command) => record.commands.some((had) => sameTrusted(had, command)));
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
