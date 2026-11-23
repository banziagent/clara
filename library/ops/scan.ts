/**
 * `board.scan` (D4): the TODO and FIXME comments `clara scan` found in a repository's files,
 * made into tickets. The CLI reads the files; this operation takes what it found, so the same
 * comments give the same tickets from any door.
 *
 * It previews by default: nothing is written until `apply` is given. Each ticket carries its
 * comment in `origin` (`scan:<path>#<hash of its words>`, see `library/scan/todos.ts`), and a
 * comment whose origin is on a ticket already, live or archived, is left alone. So scanning again
 * makes only the comments that are new, a comment keeps its ticket when lines above it move, and
 * archiving a ticket is how a person says no to a comment for good.
 */
import { z } from 'zod';
import { commentTitle, SCAN_MARKERS, type ScanComment, scanOrigins } from '../scan/todos.js';
import { defineOperation } from './define.js';
import { ticketCreate } from './tickets.js';
import type { Transaction } from './tx.js';

/** The most comments one scan takes: a large repository's backlog of them fits. */
export const SCAN_MAX = 10_000;

/** A path from the top of the repository, with `/`, that stays inside it. */
const pathIn = z
  .string()
  .min(1)
  .max(1000, 'must be at most 1000 characters')
  .regex(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point.
    /^(?![/\\])(?!(?:.*[/\\])?\.\.(?:[/\\]|$))(?![A-Za-z]:)[^\u0000-\u001f\u007f]+$/u,
    'must be a path from the top of the repository, such as src/app.ts, that stays inside it',
  );

const commentIn = z.strictObject({
  path: pathIn,
  line: z.number().int().min(1),
  marker: z.enum(SCAN_MARKERS),
  text: z.string().max(1000, 'must be at most 1000 characters'),
});

const proposed = z.object({
  path: z.string(),
  line: z.number(),
  marker: z.enum(SCAN_MARKERS),
  text: z.string(),
  title: z.string(),
  type: z.enum(['task', 'bug']),
  origin: z.string(),
  /** The ticket: made now, or made by an earlier scan; `null` in a preview. */
  ticket: z.string().nullable(),
});
type Proposed = z.output<typeof proposed>;

/** Every ticket an earlier scan made, live or archived, by its `origin`. */
function scannedBefore(tx: Transaction): Map<string, string> {
  const made = new Map<string, string>();
  for (const tickets of [tx.archivedTickets(), tx.liveTickets()]) {
    for (const ticket of tickets.values()) {
      if (ticket.origin?.startsWith('scan:')) made.set(ticket.origin, ticket.id);
    }
  }
  return made;
}

/** `text` as inline code, whatever backticks it holds. */
function code(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return longest === 0 ? `${fence}${text}${fence}` : `${fence} ${text} ${fence}`;
}

/** The ticket's description: where the comment was found, and its words in full. */
function description(comment: ScanComment): string {
  const where = `Found by \`clara scan\`: a ${comment.marker} comment at ${code(`${comment.path}:${comment.line}`)}.`;
  return comment.text === '' ? where : `${where}\n\n> ${comment.text}`;
}

export const boardScan = defineOperation({
  name: 'board.scan',
  title: 'Make tickets from TODO and FIXME comments',
  description:
    "Takes the TODO and FIXME comments found in the repository's files, as `clara scan` finds them, and shows the ticket each would make, leaving out a comment a ticket already came from, live or archived. With `apply`, makes them in the backlog: a bug for a FIXME and a task for a TODO, titled with the comment's words, with its file and line in the description and the comment in `origin`, so scanning again makes only what is new.",
  input: z.strictObject({
    comments: z
      .array(commentIn)
      .max(SCAN_MAX)
      .describe(
        'The comments found, each with its path from the top of the repository, its line, TODO or FIXME, and its words.',
      ),
    apply: z
      .boolean()
      .default(false)
      .describe('True makes the tickets; false, the default, only shows them.'),
  }),
  output: z.object({
    /** The comments given a ticket now, or in a preview the ones that would be. */
    created: z.array(proposed),
    /** The comments a ticket came from already. */
    existing: z.array(proposed),
    apply: z.boolean(),
  }),
  callers: ['person', 'agent'],
  doors: ['cli', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const made = scannedBefore(tx);
    const origins = scanOrigins(input.comments);
    const created: Proposed[] = [];
    const existing: Proposed[] = [];
    for (const [index, comment] of input.comments.entries()) {
      const origin = origins[index] as string;
      const item: Proposed = {
        ...comment,
        title: commentTitle(comment),
        type: comment.marker === 'FIXME' ? 'bug' : 'task',
        origin,
        ticket: made.get(origin) ?? null,
      };
      if (item.ticket !== null) {
        existing.push(item);
        continue;
      }
      if (!input.apply) {
        created.push(item);
        continue;
      }
      const { ticket } = await ticketCreate.run(
        tx,
        ticketCreate.input.parse({
          title: item.title,
          type: item.type,
          status: 'backlog',
          description: description(comment),
        }),
      );
      tx.saveTicket({ ...ticket, origin });
      made.set(origin, ticket.id);
      created.push({ ...item, ticket: ticket.id });
    }
    return { created, existing, apply: input.apply };
  },
});
