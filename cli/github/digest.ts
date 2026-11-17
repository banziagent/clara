/**
 * The Action's `digest` mode (D12, D-133), on a schedule: the standup or the sprint's summary,
 * posted to a webhook. Slack's and Discord's webhooks get their own markup, with everything
 * the board says escaped so a ticket title can neither ping a channel nor add a link; any other
 * address gets plain text and the same report as JSON.
 *
 * The address is a secret, `CLARA_WEBHOOK_URL`, since anyone who has it can post. It is never
 * printed and never put in a message, and it must be https (or plain http to this machine,
 * which never leaves it). Without it the mode says so and posts nothing, so a repository that
 * has not set one has a green run.
 */
import { fail, isClaraError } from '../../library/errors.js';
import type { Sprint, Ticket } from '../../library/model/types.js';
import { loadBoard } from '../../library/ops/load.js';
import { type AnyOperation, findOperation } from '../../library/ops/registry.js';
import { VERSION } from '../../library/version.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { type ActionsRun, addSummary, annotation, setOutput } from './actions.js';
import { safeAddress } from './api.js';
import { discordText, markdownText, slackText } from './markdown.js';

/** How long the webhook has to answer. */
const POST_MS = 30_000;
/** The most tickets a section lists; a chat message is read at a glance. */
const SECTION_CAP = 10;
/** Discord refuses a message longer than this. */
const DISCORD_LIMIT = 2000;

export const DIGESTS = ['standup', 'sprint'] as const;
type Kind = (typeof DIGESTS)[number];

interface Item {
  id: string;
  title: string;
  /** Who it is assigned to. */
  who?: string;
  /** A word on it, such as the question a blocked ticket waits on. */
  note?: string;
}

interface Section {
  heading: string;
  count: number;
  items: Item[];
}

/** A digest before it is written for a particular chat. */
export interface Digest {
  kind: Kind;
  title: string;
  /** Lines said before the sections, such as the sprint's progress. */
  lead: string[];
  sections: Section[];
  /** What is said when there are no sections. */
  empty: string;
}

export type Target = 'slack' | 'discord' | 'plain';

/** The chat a webhook address belongs to, which decides the message's shape. */
export function targetOf(url: URL): Target {
  if (url.hostname === 'hooks.slack.com') return 'slack';
  const discord = ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'];
  if (discord.includes(url.hostname) && url.pathname.startsWith('/api/webhooks/')) return 'discord';
  return 'plain';
}

const item = (ticket: Ticket, note?: string): Item => ({
  id: ticket.id,
  title: ticket.title,
  ...(ticket.assignee !== undefined && ticket.assignee !== null && { who: ticket.assignee }),
  ...(note !== undefined && { note }),
});

const section = (heading: string, items: Item[]): Section => ({
  heading,
  count: items.length,
  items: items.slice(0, SECTION_CAP),
});

async function standup(context: Context, name: string, since: string): Promise<Digest> {
  const op = findOperation('project.standup') as AnyOperation;
  const report = (
    await context.call<{
      done: Ticket[];
      in_review: Ticket[];
      in_progress: Ticket[];
      blocked: Ticket[];
      stale: string[];
    }>(op, { since })
  ).value;
  const stale = new Set(report.stale);
  return {
    kind: 'standup',
    title: `${name}: standup for the last ${since}`,
    lead: [],
    sections: [
      section(
        'Done',
        report.done.map((ticket) => item(ticket)),
      ),
      section(
        'Waiting for review',
        report.in_review.map((ticket) => item(ticket)),
      ),
      section(
        'In progress',
        report.in_progress.map((ticket) =>
          item(ticket, stale.has(ticket.id) ? 'no news for a while' : undefined),
        ),
      ),
      section(
        'Blocked',
        report.blocked.map((ticket) => item(ticket, ticket.blocked_question ?? undefined)),
      ),
    ].filter((entry) => entry.count > 0),
    empty: `Nothing moved in the last ${since}, and nothing is in progress.`,
  };
}

async function sprintSummary(context: Context, name: string): Promise<Digest | undefined> {
  const op = findOperation('sprint.show') as AnyOperation;
  let shown: {
    sprint: Sprint;
    tickets: Ticket[];
    done: number;
    points: number;
    points_done: number;
  };
  try {
    shown = (await context.call<typeof shown>(op, {})).value;
  } catch (error) {
    if (isClaraError(error) && error.code === 'NOT_FOUND') return undefined;
    throw error;
  }
  const { sprint, tickets } = shown;
  const open = tickets.filter((ticket) => ticket.status !== 'done');
  const progress = `${shown.done} of ${plural(tickets.length, 'ticket')} done${shown.points > 0 ? `, ${shown.points_done} of ${plural(shown.points, 'point')}` : ''}${sprint.end === undefined ? '' : `; it ends on ${sprint.end}`}.`;
  return {
    kind: 'sprint',
    title: `${name}: ${sprint.name}`,
    lead: [...(sprint.goal === undefined ? [] : [`Goal: ${sprint.goal}`]), progress],
    sections: [
      section(
        'Blocked',
        open
          .filter((ticket) => ticket.status === 'blocked')
          .map((ticket) => item(ticket, ticket.blocked_question ?? undefined)),
      ),
      section(
        'In progress',
        open
          .filter((ticket) => ticket.status === 'in_progress' || ticket.status === 'in_review')
          .map((ticket) => item(ticket)),
      ),
      section(
        'Not started',
        open
          .filter((ticket) => ticket.status === 'todo' || ticket.status === 'backlog')
          .map((ticket) => item(ticket)),
      ),
    ].filter((entry) => entry.count > 0),
    empty: 'Every ticket in the sprint is done.',
  };
}

/** The digest as the chat it goes to reads it. */
export function digestText(digest: Digest, target: Target): string {
  const clean =
    target === 'slack'
      ? slackText
      : target === 'discord'
        ? discordText
        : (text: string) => text.replace(/\s+/gu, ' ').trim();
  const bold = (text: string) =>
    target === 'slack' ? `*${text}*` : target === 'discord' ? `**${text}**` : text;
  const lines = [bold(clean(digest.title)), ...digest.lead.map(clean)];
  for (const entry of digest.sections) {
    lines.push('', bold(`${entry.heading} (${entry.count})`));
    for (const one of entry.items) {
      const extra = [one.who, one.note]
        .filter((part) => part !== undefined)
        .map((part) => clean(part as string));
      lines.push(
        `• ${clean(one.id)} ${clean(one.title)}${extra.length === 0 ? '' : ` (${extra.join('; ')})`}`,
      );
    }
    if (entry.count > entry.items.length)
      lines.push(`and ${entry.count - entry.items.length} more`);
  }
  if (digest.sections.length === 0) lines.push('', clean(digest.empty));
  let text = lines.join('\n');
  if (target === 'discord' && text.length > DISCORD_LIMIT) {
    text = `${text.slice(0, DISCORD_LIMIT - 2)}\n…`;
  }
  return text;
}

/** What is posted: each chat's own shape, or plain text and the report as JSON. */
export function digestBody(digest: Digest, target: Target): unknown {
  const text = digestText(digest, target);
  // A link in a title shows no preview: unfurling fetches it, and the page could be anyone's.
  if (target === 'slack') return { text, mrkdwn: true, unfurl_links: false, unfurl_media: false };
  // No mention in the text may ping anyone, whatever it looks like; flag 4 suppresses embeds.
  if (target === 'discord') return { content: text, allowed_mentions: { parse: [] }, flags: 4 };
  return { text, clara: digest };
}

async function post(url: URL, body: unknown, fetcher: typeof fetch): Promise<void> {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `clara/${VERSION}` },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(POST_MS),
    });
  } catch (error) {
    // The error's own words can hold the address, which is secret: only its kind is said.
    const timedOut = (error as Error).name === 'TimeoutError';
    const code = ((error as Error).cause as { code?: unknown } | undefined)?.code;
    throw fail(
      'WEBHOOK_ERROR',
      timedOut
        ? `The webhook did not answer within ${POST_MS / 1000} s.`
        : `The webhook could not be reached${typeof code === 'string' ? ` (${code})` : ''}.`,
      'Check that the CLARA_WEBHOOK_URL secret holds the whole address the chat gave, then run the workflow again.',
    );
  }
  await response.text().catch(() => '');
  if (!response.ok) {
    throw fail(
      'WEBHOOK_ERROR',
      `The webhook refused the digest with ${response.status}.`,
      response.status === 404 || response.status === 410
        ? 'The webhook is gone: make a new one in the chat, and put its address in the CLARA_WEBHOOK_URL secret.'
        : 'Run the workflow again; if it keeps failing, check the webhook in the chat that made it.',
      { status: response.status },
    );
  }
}

export async function digest(
  context: Context,
  run: ActionsRun,
  input: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  const kind = (input.digest ?? 'standup') as Kind;
  if (!DIGESTS.includes(kind)) {
    throw fail(
      'INVALID_INPUT',
      `--digest is standup or sprint, not "${String(kind).slice(0, 40)}".`,
      'Leave it out for the standup.',
    );
  }
  const since = typeof input.since === 'string' ? input.since : '24h';
  const name = (await loadBoard(context.session().storage)).config.name;
  const made =
    kind === 'sprint' ? await sprintSummary(context, name) : await standup(context, name, since);

  const say = (posted: boolean, line: string, report?: Digest) => {
    setOutput(run, 'posted', String(posted));
    if (context.globals.json) context.json({ posted, digest: report ?? null, note: line });
    else context.out([line]);
    return 0;
  };
  if (made === undefined) {
    addSummary(
      run,
      '### Clara digest\n\nNo sprint is running, so there is no sprint summary to post.',
    );
    return say(
      false,
      annotation('notice', 'No sprint is running, so there is no sprint summary to post.'),
    );
  }
  const preview = [
    '### Clara digest',
    '',
    `**${markdownText(made.title)}**`,
    ...made.lead.map((line) => markdownText(line)),
  ];
  for (const entry of made.sections) {
    preview.push('', `${markdownText(entry.heading)}: ${entry.count}`);
    for (const one of entry.items)
      preview.push(`- ${markdownText(one.id)} ${markdownText(one.title)}`);
  }
  if (made.sections.length === 0) preview.push('', markdownText(made.empty));

  const secret = context.io.env.CLARA_WEBHOOK_URL?.trim() ?? '';
  if (secret === '') {
    addSummary(
      run,
      [...preview, '', 'Not posted: the repository has no CLARA_WEBHOOK_URL secret.'].join('\n'),
    );
    return say(
      false,
      annotation(
        'notice',
        'The digest was not posted: there is no CLARA_WEBHOOK_URL secret. Add the address of a Slack, Discord or other webhook as a repository secret to post it.',
      ),
      made,
    );
  }
  const url = safeAddress(secret);
  if (url === undefined) {
    throw fail(
      'INVALID_INPUT',
      'The CLARA_WEBHOOK_URL secret is not an https address, so the digest was not posted.',
      'Put the whole address the chat gave for its webhook in the secret, starting with https://.',
    );
  }
  const target = targetOf(url);
  await post(url, digestBody(made, target), fetcher);
  addSummary(
    run,
    [
      ...preview,
      '',
      `Posted to the ${target === 'plain' ? 'webhook' : target === 'slack' ? 'Slack webhook' : 'Discord webhook'}.`,
    ].join('\n'),
  );
  return say(
    true,
    `Posted the ${kind === 'sprint' ? "sprint's summary" : 'standup'} to the ${target === 'plain' ? 'webhook' : target === 'slack' ? 'Slack webhook' : 'Discord webhook'}.`,
    made,
  );
}
