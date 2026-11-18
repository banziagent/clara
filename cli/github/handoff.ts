/**
 * What the work mode's two jobs pass between them (D-137). The job that runs the agents holds no
 * token that can write; it leaves the board's commit and each ticket's branch in a git bundle,
 * with a manifest naming them, in a folder the workflow uploads as an artifact. The job that
 * pushes runs no agent, and reads both as a stranger's: whatever wrote them could have been an
 * agent told to by a ticket.
 */
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { fail } from '../../library/errors.js';
import { gitSaid, runGit } from '../../library/git/exec.js';
import { isTicketId } from '../../library/model/ids.js';

export const BUNDLE = 'work.bundle';
export const MANIFEST = 'work.json';
/** Where the bundle keeps the board's commit, and each ticket's. */
export const BOARD_REF = 'refs/clara/board';
export const ticketRef = (id: string): string => `refs/clara/tickets/${id}`;

const AGAIN = 'The tickets stay as they were on the base branch; the next run works them again.';

/** The most a manifest can say: dozens of tickets, never megabytes. */
const MANIFEST_BYTES = 256 * 1024;
const SHA = z.string().regex(/^[0-9a-f]{40}$/);

const Manifest = z.strictObject({
  format: z.literal(1),
  /** The base branch's commit the work was done on. */
  base: SHA,
  /** The commit holding the board's changes, whose one parent is `base`, or null. */
  board: SHA.nullable(),
  tickets: z
    .array(
      z.strictObject({
        id: z.string().refine(isTicketId, 'not a ticket id'),
        branch: z.string().min(1).max(250),
        commit: SHA,
      }),
    )
    .max(64),
});
export type Handoff = z.infer<typeof Manifest>;

/** Writes the bundle and the manifest into `out`, an empty folder outside the repository. */
export async function writeHandoff(root: string, out: string, handoff: Handoff): Promise<void> {
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length > 0) {
    throw fail(
      'INVALID_PATH',
      `${out} is not empty.`,
      'Name a new folder for the work, such as "$RUNNER_TEMP/clara-work".',
    );
  }
  const refs: string[] = [];
  const point = (ref: string, commit: string) => {
    const ran = runGit(root, ['update-ref', ref, commit]);
    if (!ran.ok) {
      throw fail('GIT_ERROR', `Git could not name ${commit} as ${ref}: ${gitSaid(ran)}`, AGAIN);
    }
    refs.push(ref);
  };
  if (handoff.board !== null) point(BOARD_REF, handoff.board);
  for (const ticket of handoff.tickets) point(ticketRef(ticket.id), ticket.commit);
  if (refs.length > 0) {
    const made = runGit(root, [
      'bundle',
      'create',
      '--quiet',
      join(out, BUNDLE),
      ...refs,
      `^${handoff.base}`,
    ]);
    if (!made.ok) {
      throw fail('GIT_ERROR', `Git could not bundle the work: ${gitSaid(made)}`, AGAIN);
    }
  }
  await writeFile(join(out, MANIFEST), `${JSON.stringify(handoff, null, 2)}\n`, 'utf8');
}

/** Reads the manifest the work job left in `dir`, refusing anything it would not have written. */
export async function readHandoff(dir: string): Promise<{ handoff: Handoff; bundle: string }> {
  const path = join(dir, MANIFEST);
  const refuse = (why: string) =>
    fail(
      'INVALID_INPUT',
      `The work in ${dir} cannot be landed: ${why}`,
      'Run the workflow again. The work job writes this folder, and nothing else should.',
    );
  let text: string;
  try {
    if ((await stat(path)).size > MANIFEST_BYTES) throw refuse(`${MANIFEST} is too large.`);
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw refuse(`it has no ${MANIFEST}.`);
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw refuse(`${MANIFEST} is not JSON.`);
  }
  const parsed = Manifest.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw refuse(
      `${MANIFEST} is not a manifest of work, at ${issue?.path.join('.') || 'its top'}.`,
    );
  }
  const ids = parsed.data.tickets.map((ticket) => ticket.id);
  if (new Set(ids).size !== ids.length) throw refuse('it names a ticket twice.');
  return { handoff: parsed.data, bundle: join(dir, BUNDLE) };
}
