/**
 * What `clara init` can learn about a repository without running anything in it: the checks
 * its own scripts already define, the commands that install what it needs, and which
 * coding-agent CLIs are on this machine. Files are read, never executed; the PATH is searched,
 * and nothing found there is run.
 */
import { accessSync, constants, existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { envValue } from '../library/conductor/launch.js';

export interface ProposedCheck {
  name: string;
  run: string;
}

/** Scripts in package.json that are checks, in the order a person would run them. */
const PACKAGE_SCRIPTS = ['lint', 'typecheck', 'check', 'test'] as const;

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** The package manager the lockfile says the project uses. */
function packageManager(root: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(root, 'bun.lockb')) || existsSync(join(root, 'bun.lock'))) return 'bun';
  return 'npm';
}

function nodeChecks(root: string): ProposedCheck[] {
  const text = readText(join(root, 'package.json'));
  if (text === undefined) return [];
  let scripts: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text) as { scripts?: unknown };
    if (parsed.scripts !== null && typeof parsed.scripts === 'object') {
      scripts = parsed.scripts as Record<string, unknown>;
    }
  } catch {
    return [];
  }
  const manager = packageManager(root);
  const checks: ProposedCheck[] = [];
  for (const name of PACKAGE_SCRIPTS) {
    const script = scripts[name];
    if (typeof script !== 'string' || script.trim() === '') continue;
    // npm's placeholder test script fails on purpose; it is not a check.
    if (name === 'test' && script.includes('no test specified')) continue;
    const run = name === 'test' && manager !== 'bun' ? `${manager} test` : `${manager} run ${name}`;
    checks.push({ name, run });
  }
  return checks;
}

function makeTargets(text: string): Set<string> {
  const targets = new Set<string>();
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z][\w-]*)\s*:(?!=)/.exec(line);
    if (match) targets.add(match[1] as string);
  }
  return targets;
}

/**
 * The checks a repository already has: package.json scripts, then the usual commands of a
 * Rust, Go or Python project, then Makefile targets when nothing else was found.
 */
export function proposeChecks(root: string): ProposedCheck[] {
  const checks = nodeChecks(root);
  if (existsSync(join(root, 'Cargo.toml'))) {
    checks.push({ name: 'cargo-test', run: 'cargo test' });
  }
  if (existsSync(join(root, 'go.mod'))) {
    checks.push({ name: 'go-vet', run: 'go vet ./...' }, { name: 'go-test', run: 'go test ./...' });
  }
  const pyproject = readText(join(root, 'pyproject.toml'));
  if (pyproject !== undefined) {
    if (/\bruff\b/.test(pyproject)) checks.push({ name: 'ruff', run: 'ruff check .' });
    if (/\bpytest\b/.test(pyproject)) checks.push({ name: 'pytest', run: 'pytest' });
  }
  if (checks.length === 0) {
    const makefile = readText(join(root, 'Makefile'));
    if (makefile !== undefined) {
      const targets = makeTargets(makefile);
      for (const target of ['lint', 'test']) {
        if (targets.has(target)) checks.push({ name: target, run: `make ${target}` });
      }
    }
  }
  return checks;
}

/**
 * The commands a fresh worktree needs before its checks can pass (`conductor.setup`, D8): an
 * install from the lockfile, in the form that refuses to change it, so an agent's run starts
 * from what the project pinned. A project with no lockfile gets no install proposed, since
 * installing would choose versions; one that keeps its environment elsewhere, such as Python
 * with plain pip, gets none either, since installing there could reach outside the worktree.
 */
export function proposeSetup(root: string): string[] {
  const setup: string[] = [];
  const has = (name: string) => existsSync(join(root, name));
  if (has('package.json')) {
    if (has('pnpm-lock.yaml')) setup.push('pnpm install --frozen-lockfile');
    else if (has('yarn.lock'))
      // Yarn 2 and later keep their settings in .yarnrc.yml and renamed the flag.
      setup.push(
        has('.yarnrc.yml') ? 'yarn install --immutable' : 'yarn install --frozen-lockfile',
      );
    else if (has('bun.lock') || has('bun.lockb')) setup.push('bun install --frozen-lockfile');
    else if (has('package-lock.json') || has('npm-shrinkwrap.json')) setup.push('npm ci');
  }
  if (has('Cargo.lock')) setup.push('cargo fetch --locked');
  if (has('go.sum')) setup.push('go mod download');
  if (has('uv.lock')) setup.push('uv sync --frozen');
  else if (has('poetry.lock')) setup.push('poetry install --no-interaction');
  return setup;
}

/**
 * The coding-agent CLIs Clara knows, by the command each installs: the agents it has adapters
 * for (D8), then Aider, which runs as a custom agent (D-108).
 */
export const AGENT_COMMANDS = [
  'claude',
  'codex',
  'gemini',
  'agy',
  'cursor-agent',
  'opencode',
  'copilot',
  'aider',
];

function isProgram(path: string, windows: boolean): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (windows) return true;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Which of the agent CLIs are on the PATH. Nothing is run. */
export function findAgentCommands(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const windows = platform === 'win32';
  const dirs = (envValue(env, 'PATH', platform) ?? '')
    .split(windows ? ';' : delimiter)
    .filter(Boolean);
  const extensions = windows
    ? (envValue(env, 'PATHEXT', platform) ?? '.EXE;.CMD;.BAT')
        .split(';')
        .map((ext) => ext.toLowerCase())
    : [''];
  return AGENT_COMMANDS.filter((command) =>
    dirs.some((dir) => extensions.some((ext) => isProgram(join(dir, `${command}${ext}`), windows))),
  );
}

/** Another tool's board kept in the repository, which `clara import` can read. */
export interface FoundExport {
  source: 'beads' | 'backlog-md';
  /** The tool's name, as `clara import` gives it. */
  name: string;
  /** Relative to the repository, with `/`, as a person would type it. */
  path: string;
}

/** Whether `path` is a real file or folder: a symbolic link is not followed, as import refuses it. */
function isReal(path: string, kind: 'file' | 'folder'): boolean {
  try {
    const stat = lstatSync(path);
    return kind === 'file' ? stat.isFile() : stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * The boards of other tools that keep theirs in the repository: Beads' `.beads/issues.jsonl` and
 * Backlog.md's `backlog/` folder, which holds `tasks/`. Only their places are looked at.
 */
export function findExports(root: string): FoundExport[] {
  const found: FoundExport[] = [];
  if (
    isReal(join(root, '.beads'), 'folder') &&
    isReal(join(root, '.beads', 'issues.jsonl'), 'file')
  ) {
    found.push({ source: 'beads', name: 'Beads', path: '.beads/issues.jsonl' });
  }
  if (isReal(join(root, 'backlog'), 'folder') && isReal(join(root, 'backlog', 'tasks'), 'folder')) {
    found.push({ source: 'backlog-md', name: 'Backlog.md', path: 'backlog' });
  }
  return found;
}

/**
 * A ticket key from a folder name: `web-app` makes WA, `clara` makes CLA, `résumé` makes RES.
 * Accents are dropped from their letters; letters with no plain ASCII form end a word.
 */
export function proposeKey(folder: string): string {
  const words = folder
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => /^[A-Za-z]/.test(word));
  if (words.length === 0) return 'GEN';
  const key =
    words.length > 1
      ? words
          .slice(0, 4)
          .map((word) => word[0])
          .join('')
      : (words[0] as string).slice(0, 3);
  const upper = key.toUpperCase();
  return /^[A-Z][A-Z0-9]{1,7}$/.test(upper) ? upper : 'GEN';
}
