/**
 * `clara github setup` (D12, D-133, D-134): writes the GitHub workflows a person picks into
 * `.github/workflows/`, from the templates in `templates/workflows/`. Each runs one mode of
 * `clara github action` from npm, at this very version of Clara, so the board on GitHub is kept
 * by the same code as the board on a machine. Every action they use is pinned to a commit, every
 * job has a timeout and only the permissions it needs, and each workflow has a concurrency group.
 *
 * Clara writes only into `.github/workflows/` of this repository, never through a link, and never
 * over a workflow that differs from what it would write unless told to with `--force`. It commits
 * nothing: the person reads the workflows, commits them and pushes.
 */
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { fail } from '../../library/errors.js';
import { isAgentActor } from '../../library/model/ids.js';
import { loadBoard } from '../../library/ops/load.js';
import { PACKAGE_NAME, VERSION } from '../../library/version.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { noBoard } from '../where.js';

/** The workflows Clara writes, in the order it lists them. */
export const WORKFLOWS = ['validate', 'sync', 'routines', 'work', 'publish', 'digest'] as const;
export type WorkflowName = (typeof WORKFLOWS)[number];

/** What `clara github setup` writes when no workflow is named. */
export const DEFAULT_WORKFLOWS: readonly WorkflowName[] = ['validate', 'sync'];

/** What each workflow needs from the repository before it does anything, beyond being pushed. */
const NEEDS: Record<WorkflowName, string | undefined> = {
  validate: undefined,
  sync: 'sync pushes the board to the base branch, so a protected branch must let GitHub Actions push.',
  routines:
    'routines pushes the tickets it makes to the base branch, so a protected branch must let GitHub Actions push.',
  work: "work needs an agent's key as a repository secret, ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY, and Settings > Actions > General must allow GitHub Actions to create pull requests.",
  publish: 'publish deploys once Settings > Pages has GitHub Actions as its source.',
  digest: 'digest posts once the repository has a CLARA_WEBHOOK_URL secret.',
};

/** The file a workflow is written to, inside `.github/workflows/`. */
export function workflowFile(name: WorkflowName): string {
  return `clara-${name}.yml`;
}

/** A workflow as Clara writes it: the template, with this package, version and base branch. */
export function workflowText(template: string, base: string): string {
  return template
    .replaceAll('__CLARA_PACKAGE__', PACKAGE_NAME)
    .replaceAll('__CLARA_VERSION__', VERSION)
    .replaceAll('__BASE_BRANCH__', JSON.stringify(base));
}

/** The workflows named, each once and in Clara's order, or the default ones. */
function picked(input: unknown): WorkflowName[] {
  const words = typeof input === 'string' ? input.split(/[\s,]+/).filter((w) => w !== '') : [];
  if (words.length === 0) return [...DEFAULT_WORKFLOWS];
  const wanted = new Set(words.includes('all') ? WORKFLOWS : words);
  const unknown = [...wanted].filter((word) => !(WORKFLOWS as readonly string[]).includes(word));
  if (unknown.length > 0) {
    throw fail(
      'INVALID_INPUT',
      `Clara has no ${unknown.map((word) => JSON.stringify(word)).join(' or ')} workflow.`,
      `Name any of ${WORKFLOWS.join(', ')}, or all.`,
    );
  }
  return WORKFLOWS.filter((name) => wanted.has(name));
}

/** `.github/workflows/` of the repository, made if missing, refused if a link leads elsewhere. */
async function workflowsFolder(root: string): Promise<string> {
  const folder = join(root, '.github', 'workflows');
  await mkdir(folder, { recursive: true });
  const [real, realRoot] = await Promise.all([realpath(folder), realpath(root)]);
  const inside = relative(realRoot, real);
  if (inside.startsWith('..') || isAbsolute(inside)) {
    throw fail(
      'INVALID_PATH',
      `.github/workflows is a link to ${real}, outside the repository.`,
      'Clara writes only inside the repository. Make .github/workflows a plain folder.',
    );
  }
  return folder;
}

async function readIfThere(path: string): Promise<string | null> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) {
      throw fail(
        'INVALID_PATH',
        `${path} is not a plain file.`,
        'Clara writes a workflow only as a plain file, never through a link. Move it away.',
      );
    }
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

export const githubSetup: Custom = async (context, input) => {
  const actor = await context.actor();
  if (isAgentActor(actor)) {
    throw fail(
      'PERSON_ONLY',
      `${actor} is an agent, and \`clara github setup\` changes what runs on GitHub for everyone.`,
      'A person sets up the workflows, then reads, commits and pushes them.',
    );
  }
  if (!context.place.exists) throw noBoard(context.place);
  const templates = context.io.workflows?.();
  if (templates === undefined) {
    throw fail('INTERNAL', 'This build of Clara has no workflow templates.', 'Reinstall Clara.');
  }
  const names = picked(input.workflows);
  const force = input.force === true;
  const root = context.place.root;
  const base = (await loadBoard(context.session().storage)).config.conductor.base_branch;

  const wanted = await Promise.all(
    names.map(async (name) => ({
      name,
      text: workflowText(await readFile(join(templates, workflowFile(name)), 'utf8'), base),
    })),
  );
  const folder = await workflowsFolder(root);
  const found = await Promise.all(
    wanted.map(({ name }) => readIfThere(join(folder, workflowFile(name)))),
  );
  const differing = wanted.filter(({ text }, at) => found[at] !== null && found[at] !== text);
  if (differing.length > 0 && !force) {
    const files = differing.map(({ name }) => `.github/workflows/${workflowFile(name)}`);
    throw fail(
      'UNSAFE_EDIT',
      `${files.join(' and ')} ${differing.length === 1 ? 'differs' : 'differ'} from what this version of Clara writes, and Clara does not write over a workflow someone may have changed.`,
      'Look at what differs, then run it again with --force to replace it, or name only the other workflows.',
    );
  }

  const written: WorkflowName[] = [];
  const unchanged: WorkflowName[] = [];
  for (const [at, { name, text }] of wanted.entries()) {
    if (found[at] === text) {
      unchanged.push(name);
      continue;
    }
    await writeFile(join(folder, workflowFile(name)), text, 'utf8');
    written.push(name);
  }
  const development = VERSION.includes('-dev');
  const needs = names.flatMap((name) => NEEDS[name] ?? []);

  if (context.globals.json) {
    context.json({
      folder,
      version: VERSION,
      base_branch: base,
      written: written.map((name) => ({ name, file: workflowFile(name) })),
      unchanged: unchanged.map((name) => ({ name, file: workflowFile(name) })),
      needs,
    });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  const lines: string[] = [];
  const list = (picked: WorkflowName[]) => picked.map(workflowFile).join(', ');
  if (written.length > 0) {
    lines.push(
      `Wrote ${plural(written.length, 'workflow')} into .github/workflows: ${list(written)}.`,
    );
  }
  if (unchanged.length > 0) {
    lines.push(
      `${list(unchanged)} ${unchanged.length === 1 ? 'is' : 'are'} as this version writes ${unchanged.length === 1 ? 'it' : 'them'} already.`,
    );
  }
  lines.push(`They run ${PACKAGE_NAME}@${VERSION} from npm, for the base branch ${base}.`);
  if (development) {
    lines.push(
      p.dim(
        'This is a development build, which npm does not have: run setup again from a released Clara before you push them.',
      ),
    );
  }
  for (const need of needs) lines.push(p.dim(need));
  lines.push(p.dim('Read them, then commit and push them; GitHub runs them from then on.'));
  context.out(lines);
  return 0;
};
