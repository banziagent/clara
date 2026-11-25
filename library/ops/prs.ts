/**
 * Pull requests (D-162). `pr.list` gives what GitHub's `gh` last said about the pull request of
 * each ticket, as this machine keeps it, so the board can show a pull request's state. And
 * `ticket.merged` records that a ticket's pull request was merged on GitHub, which approves the
 * ticket: merging is a person's act on GitHub. No door offers it; `clara serve` and `clara sync`
 * call it when gh says a pull request is merged, so no caller can claim a merge gh did not see.
 */
import { z } from 'zod';
import { fail } from '../errors.js';
import { knownPullRequestSchema, knownPullRequests } from '../github/pr.js';
import { formatActor, SYSTEM } from '../model/ids.js';
import { pullRequestSchema } from '../model/schemas.js';
import { idIn, ticketResult } from './common.js';
import { defineOperation } from './define.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;

export const prList = defineOperation({
  name: 'pr.list',
  title: "List the tickets' pull requests",
  description:
    "What GitHub said about the pull request of each ticket that names one, as this machine last asked it: open, merged or closed, its address, and whether its checks pass. `clara serve` asks about tickets in progress and in review about once a minute, and `clara sync` each time it runs; both use GitHub's own `gh`. Kept in .clara/.local, so a board with no local folder, as in the hosted app, has none.",
  input: z.strictObject({}),
  output: z.object({ prs: z.array(knownPullRequestSchema) }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx) {
    if (tx.local === undefined) return { prs: [] };
    const live = tx.liveTickets();
    // Only what still answers for the ticket as it is: a changed `pr` makes the old answer stale.
    const prs = (await knownPullRequests(tx.local)).filter(
      (known) => live.get(known.ticket)?.pr === known.ref,
    );
    return { prs };
  },
});

/** A GitHub login, as gh gives it; an app shows as `name[bot]`. */
const loginIn = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/, 'must be a GitHub login');

export const ticketMerged = defineOperation({
  name: 'ticket.merged',
  title: 'Record a pull request merged on GitHub',
  description:
    "Approves a ticket in review whose pull request was merged on GitHub: it moves to done, and the log records the approval as Clara's, `via: pr`, with who merged it. Refused when the ticket is not in review, names another pull request, or the board turned this off with `review.merged_pr_approves`.",
  input: z.strictObject({
    id: idIn,
    pr: pullRequestSchema.describe('The pull request, as the ticket names it.'),
    url: z.string().url().max(300).describe('The address gh gave for the pull request.'),
    merged_by: loginIn.optional().describe('The GitHub login of who merged it, when gh says.'),
  }),
  output: ticketResult,
  callers: ['person'],
  doors: [],
  readOnly: false,
  run(tx, input) {
    const ticket = tx.ticket(input.id);
    if (tx.config.review.merged_pr_approves === false) {
      throw fail(
        'APPROVE_STATUS',
        `The board does not approve a ticket when its pull request is merged (review.merged_pr_approves).`,
        `Approve ${ticket.id} with \`clara approve ${ticket.id}\`, or turn it on with \`clara config review.merged_pr_approves true\`.`,
        { ticket: ticket.id },
      );
    }
    if (ticket.status !== 'in_review') {
      throw fail(
        'APPROVE_STATUS',
        `${ticket.id} is ${ticket.status}, not in review, so its merged pull request approves nothing.`,
        'A merged pull request approves only work handed in for review.',
        { ticket: ticket.id, status: ticket.status },
      );
    }
    if (ticket.pr !== input.pr) {
      throw fail(
        'INVALID_INPUT',
        `${ticket.id} names ${ticket.pr ?? 'no pull request'}, not ${input.pr}.`,
        'Only the pull request the ticket names approves it.',
        { ticket: ticket.id },
      );
    }
    const next: typeof ticket = { ...ticket, status: 'done', completed: tx.ts };
    delete next.blocked_reason;
    delete next.blocked_question;
    tx.saveTicket(next);
    tx.emit('approved', {
      ticket: ticket.id,
      // What GitHub says is a fact Clara records; the person who merged is named in the data.
      actor: formatActor(SYSTEM),
      data: {
        from: 'in_review',
        to: 'done',
        via: 'pr',
        pr: input.url,
        ...(input.merged_by !== undefined && { merged_by: input.merged_by }),
      },
    });
    return { ticket: next };
  },
});
