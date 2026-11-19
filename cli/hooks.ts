/**
 * `clara hooks install` and `clara hooks remove` (D12, D-130): git hooks that let the board
 * follow each commit and merge as it happens. Each runs `clara sync` quietly, without pulling,
 * committing or pushing: a hook never makes a commit the person did not make, nor moves their
 * branch. What it records waits in `.clara` like any command's changes, until `clara sync`
 * commits it.
 *
 * A hook does nothing while sync itself commits or pulls (`CLARA_SYNCING`), inside an agent's
 * run (`CLARA_RUN`: the conductor answers for what a run does to the board), while git replays
 * commits (a rebase, a cherry-pick or revert of several, `git am`: a change to `.clara` then
 * could stop the next step, and the commits replayed are not yet where they will stay), where
 * there is no board, or where no `clara` can be found. It runs the project's own Clara from
 * `node_modules` only when git tracks nothing there: a `clara` that came in a commit is
 * someone's script, and a pull would run it. Its exit never matters to git, and it says one line
 * when sync fails, so a broken board is not hidden. Clara writes only hooks that are its own,
 * marked so, and removes only those; a hook another tool wrote is never touched.
 */
import { chmod, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fail } from '../library/errors.js';
import { gitSaid, runGit } from '../library/git/exec.js';
import { isAgentActor } from '../library/model/ids.js';
import type { Context } from './run.js';
import { noBoard } from './where.js';

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

/** The hooks Clara installs: after a commit, and after a merge or a pull. */
export const HOOKS = ['post-commit', 'post-merge'] as const;
export type HookName = (typeof HOOKS)[number];

/** The line that marks a hook as Clara's, so it is updated and removed, and no other is. */
export const HOOK_MARK = '# Written by `clara hooks install`; `clara hooks remove` takes it away.';

/** What the hook runs Clara with. */
export const HOOK_ARGS = 'sync --no-pull --no-commit --quiet';

/** What the hook runs, and what a person adds to hooks another tool manages. */
export const HOOK_COMMAND = `clara ${HOOK_ARGS}`;

const WHEN: Record<HookName, string> = {
  'post-commit': 'After each commit',
  'post-merge': 'After each merge, a pull among them,',
};

/** The script for one hook: POSIX sh, which git runs hooks with on every platform. */
export function hookScript(name: HookName): string {
  return [
    '#!/bin/sh',
    HOOK_MARK,
    `# ${WHEN[name]} it lets the board follow the repository, as \`clara sync\` does,`,
    '# without pulling, committing or pushing. Its exit never stops git.',
    '[ -n "$CLARA_SYNCING" ] && exit 0',
    '[ -n "$CLARA_RUN" ] && exit 0',
    '[ -d .clara ] || [ -f .clara.json ] || exit 0',
    'git_dir=$(git rev-parse --git-dir 2>/dev/null) || exit 0',
    // A rebase or `git am` keeps rebase-*, a cherry-pick or revert of several keeps sequencer;
    // one cherry-pick replays nothing after it, so the board follows it.
    'for step in rebase-merge rebase-apply sequencer; do',
    '  [ -e "$git_dir/$step" ] && exit 0',
    'done',
    // The project's own Clara first, as its lockfile pins it, unless it came in a commit; then
    // one on the PATH.
    'if [ -x node_modules/.bin/clara ] && [ -z "$(git ls-files -- node_modules | head -n 1)" ]; then',
    '  clara=node_modules/.bin/clara',
    'elif command -v clara >/dev/null 2>&1; then clara=clara',
    'else exit 0',
    'fi',
    `"$clara" ${HOOK_ARGS} </dev/null >/dev/null 2>&1 ||`,
    '  echo "clara: the board could not follow this; run clara sync to see why." >&2',
    'exit 0',
    '',
  ].join('\n');
}

/** Whether a hook's text is one Clara wrote. */
export function isClaraHook(text: string): boolean {
  return text.split('\n').includes(HOOK_MARK);
}

/** The folder git runs this repository's hooks from, shared by all its worktrees. */
function hooksFolder(root: string): string {
  const custom = runGit(root, ['config', '--get', 'core.hooksPath']);
  if (custom.ok && custom.stdout.trim() !== '') {
    throw fail(
      'UNSAFE_EDIT',
      `This repository runs its hooks from ${custom.stdout.trim()}, as core.hooksPath says, so another tool manages them.`,
      `Have that tool run \`${HOOK_COMMAND}\` after commits and merges, in its post-commit and post-merge hooks.`,
    );
  }
  const ran = runGit(root, ['rev-parse', '--git-path', 'hooks']);
  if (!ran.ok) {
    throw fail(
      'GIT_ERROR',
      `Git could not say where this repository keeps its hooks: ${gitSaid(ran)}`,
      'Hooks need a git repository. Run `git init` first, or run this inside one.',
    );
  }
  const path = ran.stdout.trim();
  return isAbsolute(path) ? path : resolve(root, path);
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function forPerson(context: Context, command: 'install' | 'remove'): Promise<void> {
  const typed = command === 'install' ? 'clara hooks install' : 'clara hooks remove';
  const actor = await context.actor();
  if (isAgentActor(actor)) {
    throw fail(
      'PERSON_ONLY',
      `${actor} is an agent, and \`${typed}\` changes what git runs for every person who works in this repository.`,
      'A person installs or removes the hooks. An agent records what git says with `clara sync`.',
    );
  }
}

/** Where to show a path: from the repository's root when it is inside it. */
function shown(root: string, path: string): string {
  const inside = relative(root, path);
  return inside.startsWith('..') || isAbsolute(inside) ? path : inside;
}

export const hooksInstall: Custom = async (context) => {
  await forPerson(context, 'install');
  if (!context.place.exists) throw noBoard(context.place);
  const root = context.place.root;
  const folder = hooksFolder(root);
  const found = await Promise.all(HOOKS.map((name) => readText(join(folder, name))));
  const theirs = HOOKS.filter((_, at) => {
    const text = found[at];
    return text !== null && text !== undefined && !isClaraHook(text);
  });
  if (theirs.length > 0) {
    throw fail(
      'UNSAFE_EDIT',
      `This repository has its own ${theirs.join(' and ')} ${theirs.length === 1 ? 'hook' : 'hooks'} in ${shown(root, folder)}, and Clara changes only hooks it wrote.`,
      `Add \`${HOOK_COMMAND}\` to ${theirs.length === 1 ? 'it' : 'each'} yourself, then run \`clara hooks install\` again for any that are missing.`,
    );
  }
  const written: HookName[] = [];
  for (const [at, name] of HOOKS.entries()) {
    const path = join(folder, name);
    const text = hookScript(name);
    if (found[at] !== text) {
      await writeFile(path, text, { encoding: 'utf8', mode: 0o755 });
      written.push(name);
    }
    // The mode is set on creation only; a hook that lost its own runs never.
    await chmod(path, 0o755);
  }
  if (context.globals.json) {
    context.json({ folder, hooks: [...HOOKS], written });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  context.out([
    written.length === 0
      ? `The post-commit and post-merge hooks in ${shown(root, folder)} are Clara's already, as this version writes them.`
      : `Installed the post-commit and post-merge hooks in ${shown(root, folder)}.`,
    'After each commit and merge they link commits and branches to tickets and close what merged, as clara sync does.',
    p.dim(
      'They never pull, commit or push: run clara sync to commit what they record. clara hooks remove takes them away.',
    ),
  ]);
  return 0;
};

export const hooksRemove: Custom = async (context) => {
  await forPerson(context, 'remove');
  const root = context.place.root;
  const folder = hooksFolder(root);
  const removed: HookName[] = [];
  for (const name of HOOKS) {
    const path = join(folder, name);
    const text = await readText(path);
    if (text !== null && isClaraHook(text)) {
      await rm(path, { force: true });
      removed.push(name);
    }
  }
  if (context.globals.json) {
    context.json({ folder, removed });
    return 0;
  }
  if (context.globals.quiet) return 0;
  context.out([
    removed.length === 0
      ? `No hook of Clara's in ${shown(root, folder)}: nothing to remove.`
      : `Removed Clara's ${removed.join(' and ')} ${removed.length === 1 ? 'hook' : 'hooks'} from ${shown(root, folder)}.`,
  ]);
  return 0;
};
