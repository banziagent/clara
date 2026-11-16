/**
 * Sync (D12, D-129): the board follows its repository. Linking records the commits and
 * branches that name a ticket on it, and a commit that closes a ticket moves it to done when
 * it lands on the base branch, credited to who merged it. The rules are in `rules/sync.ts`;
 * this reads git through the session and writes what they say. No door offers it: `clara sync`
 * pulls before and commits after, and the hosted app has no checkout to read.
 */
import { z } from 'zod';
import { fail } from '../errors.js';
import { effectiveEvents } from '../log/log.js';
import type { GitCommit } from '../model/history.js';
import { formatActor, SYSTEM } from '../model/ids.js';
import type { Ticket } from '../model/types.js';
import { syncChanges } from '../rules/sync.js';
import { defineOperation } from './define.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;

const linkedCommit = z.object({
  sha: z.string(),
  subject: z.string(),
  at: z.string(),
  author: z.string(),
});

export const syncApply = defineOperation({
  name: 'sync.apply',
  title: 'Follow the repository',
  description:
    "Links the commits and branches that name a ticket to it, and moves a ticket to done when a commit whose message closes it lands on the base branch, credited to who merged it. Reads this checkout's git history and changes nothing in git. With dry_run it says what it would record and records nothing.",
  input: z.strictObject({ dry_run: z.boolean().optional() }),
  output: z.object({
    dry_run: z.boolean(),
    tickets: z.array(
      z.object({
        id: z.string(),
        commits: z.array(linkedCommit),
        branches: z.array(z.string()),
        landed: z.array(z.string()),
        closed: z
          .object({
            from: z.string(),
            commit: z.string(),
            merge: z.string().optional(),
            by: z.string(),
          })
          .optional(),
      }),
    ),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: [],
  readOnly: false,
  async run(tx, input) {
    const history = tx.repo?.history;
    const key = tx.config.key;
    const base = tx.config.conductor.base_branch;
    const branches = history?.branches();
    const naming = history?.naming(key);
    const onBase = history?.onBase(base, key);
    if (
      history === undefined ||
      branches === undefined ||
      naming === undefined ||
      onBase === undefined
    ) {
      throw fail(
        'GIT_ERROR',
        'Sync reads the git history of the board, and this board is not in a git checkout Clara can read.',
        'Run `clara sync` inside a clone of the repository the board is in.',
      );
    }
    const landings = new Map<string, GitCommit | undefined>();
    const live = tx.liveTickets();
    const changes = syncChanges({
      key,
      tickets: live,
      events: effectiveEvents(await tx.allEvents()),
      branches,
      naming,
      onBase,
      landing(sha) {
        if (!landings.has(sha)) landings.set(sha, history.landing(base, sha));
        return landings.get(sha);
      },
    });

    const system = formatActor(SYSTEM);
    const tickets = changes.map((change) => {
      const closed =
        change.close === undefined ? undefined : { ...change.close, by: change.close.by ?? system };
      if (input.dry_run !== true) {
        // What git says is a fact, not anyone's act: Clara records it.
        tx.emit('synced', {
          ticket: change.ticket,
          actor: system,
          data: {
            ...(change.commits.length > 0 && { commits: change.commits }),
            ...(change.branches.length > 0 && { branches: change.branches }),
            ...(change.landed.length > 0 && { landed: change.landed }),
          },
        });
        if (closed !== undefined) {
          const ticket = live.get(change.ticket) as Ticket;
          const next: Ticket = { ...ticket, status: 'done', completed: tx.ts };
          delete next.blocked_reason;
          delete next.blocked_question;
          tx.saveTicket(next);
          tx.emit('moved', {
            ticket: change.ticket,
            actor: closed.by,
            data: {
              from: closed.from,
              to: 'done',
              via: 'merge',
              commit: closed.commit,
              ...(closed.merge !== undefined && { merge: closed.merge }),
            },
          });
        }
      }
      return {
        id: change.ticket,
        commits: change.commits,
        branches: change.branches,
        landed: change.landed,
        ...(closed !== undefined && { closed }),
      };
    });
    return { dry_run: input.dry_run === true, tickets };
  },
});
