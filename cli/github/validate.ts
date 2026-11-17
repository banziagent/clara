/**
 * The Action's `validate` mode (D12, D-133), on pull requests: the doctor on the pull request's
 * checkout, and the tickets merging it marks done, found in its title and its commits by the
 * merge rules' own reading (D-129). Both go in one comment on the pull request, kept up to date
 * rather than added again, and in the job's summary. The check fails only when the doctor finds
 * an error. Ticket titles and the doctor's words are escaped, so the board cannot notify anyone
 * or put markup in the comment.
 */
import { relative, sep } from 'node:path';
import { z } from 'zod';
import { fail, isClaraError } from '../../library/errors.js';
import { commitsBetween } from '../../library/git/history.js';
import type { GitCommit } from '../../library/model/history.js';
import { loadBoard } from '../../library/ops/load.js';
import { type AnyOperation, findOperation } from '../../library/ops/registry.js';
import { idsClosed } from '../../library/rules/sync.js';
import { VERSION } from '../../library/version.js';
import { plural, statusWord } from '../print.js';
import type { Context } from '../run.js';
import { type ActionsRun, addSummary, annotation, eventPayload, setOutput } from './actions.js';
import { type GitHubApi, gitHubApi } from './api.js';
import { markdownCode, markdownText } from './markdown.js';

/** What marks the Action's own comment, so a later run updates it. */
export const VALIDATE_MARKER = '<!-- clara:validate -->';
/** The most tickets one pull request is checked for; more is a list no one reads. */
const NAMED_CAP = 50;
/** Pages of 100 comments looked through for the Action's own. */
const COMMENT_PAGES = 10;

const sha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
const repo = z.object({ full_name: z.string() });
const pullRequestEvent = z.object({
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    base: z.object({ sha, repo }),
    head: z.object({ sha, repo: repo.nullable() }),
  }),
});
type PullRequest = z.infer<typeof pullRequestEvent>['pull_request'];

const commentList = z.array(
  z.object({
    id: z.number().int().positive(),
    body: z.string().nullish(),
    user: z.object({ type: z.string() }).nullish(),
  }),
);

interface Finding {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  hint: string;
  path?: string;
}

/** A ticket the pull request names with a closing keyword, and what merging does to it. */
export interface Named {
  id: string;
  /** `title`, or the short hashes of the commits that name it. */
  in: string[];
  outcome: 'closes' | 'done' | 'epic' | 'unknown';
  title?: string;
  status?: string;
}

export interface Validated {
  pull_request: number | null;
  head: string | null;
  named: Named[];
  /** Whether the pull request's commits were read, not its title alone. */
  commits_read: boolean;
  /** Whether the board's settings could be read, which finding its tickets needs. */
  key_read: boolean;
  doctor: { findings: Finding[]; errors: number; warnings: number };
  comment: 'created' | 'updated' | 'unchanged' | 'not posted';
  /** Why the comment was not posted. */
  comment_note?: string;
}

const short = (text: string) => text.slice(0, 7);
/** `in progress` as a table cell says it: `In progress`, as the web app does. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The pull request's event, or undefined when the run was started by something else. */
function pullRequest(run: ActionsRun): PullRequest | undefined {
  if (run.event === 'pull_request_target') {
    throw fail(
      'INVALID_INPUT',
      'validate runs on pull_request, not pull_request_target, which checks out the base branch rather than the pull request.',
      'Change the workflow to run on pull_request.',
    );
  }
  if (run.event !== 'pull_request') return undefined;
  const parsed = pullRequestEvent.safeParse(eventPayload(run));
  if (!parsed.success) {
    throw fail(
      'PARSE_ERROR',
      "The pull request's event from GitHub Actions is not what Clara expected.",
      'Run the workflow again; the event comes from GitHub, not from the board.',
    );
  }
  return parsed.data.pull_request;
}

/** The tickets named with a closing keyword, in the title first, then oldest commit first. */
function namedIds(
  title: string,
  commits: readonly GitCommit[],
  key: string,
): Map<string, string[]> {
  const named = new Map<string, string[]>();
  const add = (id: string, where: string) => {
    const was = named.get(id);
    if (was === undefined) {
      if (named.size < NAMED_CAP) named.set(id, [where]);
    } else if (!was.includes(where)) was.push(where);
  };
  for (const id of idsClosed(title, key)) add(id, 'title');
  for (const commit of [...commits].reverse()) {
    for (const id of idsClosed(commit.message, key)) add(id, short(commit.sha));
  }
  return named;
}

async function lookUp(context: Context, id: string, where: string[]): Promise<Named> {
  try {
    const op = findOperation('ticket.get') as AnyOperation;
    const { ticket } = (
      await context.call<{ ticket: { title: string; status: string; type: string } }>(op, { id })
    ).value;
    const outcome = ticket.type === 'epic' ? 'epic' : ticket.status === 'done' ? 'done' : 'closes';
    return { id, in: where, outcome, title: ticket.title, status: ticket.status };
  } catch (error) {
    if (isClaraError(error) && error.code === 'NOT_FOUND') {
      return { id, in: where, outcome: 'unknown' };
    }
    throw error;
  }
}

/** The board's folder from the repository's root, with forward slashes, as GitHub names files. */
function boardFolder(context: Context): string {
  return (relative(context.place.root, context.place.dir) || '.clara').split(sep).join('/');
}

/** The comment, and the job's summary: what merging closes, then what the doctor found. */
export function validateMarkdown(
  report: Validated,
  key: string | undefined,
  board: string,
): string {
  const lines = [VALIDATE_MARKER, '### Clara', ''];
  const closing = report.named.filter((named) => named.outcome === 'closes');
  const where = (named: Named) =>
    named.in.map((place) => (place === 'title' ? 'the title' : markdownCode(place))).join(', ');
  if (!report.key_read) {
    lines.push(
      "The board's settings could not be read, so the tickets this pull request closes are not known. The doctor's findings below say why.",
    );
  } else if (closing.length > 0) {
    lines.push(
      closing.length === 1
        ? 'Merging this pull request marks this ticket done, credited to whoever merges it:'
        : `Merging this pull request marks these ${closing.length} tickets done, credited to whoever merges it:`,
      '',
      '| Ticket | Title | Now | Named in |',
      '|---|---|---|---|',
      ...closing.map(
        (named) =>
          `| ${markdownCode(named.id)} | ${markdownText(named.title ?? '')} | ${sentence(statusWord(named.status ?? ''))} | ${where(named)} |`,
      ),
    );
  } else {
    lines.push(
      `Merging this pull request marks no ticket done. To have it close one, write ${markdownCode(`closes ${key ?? 'APP'}-12`)} in its title or in a commit's message.`,
    );
  }
  const others = report.named.filter((named) => named.outcome !== 'closes');
  if (others.length > 0) lines.push('');
  for (const named of others) {
    const id = markdownCode(named.id);
    if (named.outcome === 'done') lines.push(`- ${id} is done already.`);
    else if (named.outcome === 'epic') {
      lines.push(`- ${id} is an epic, which is done when all its tickets are.`);
    } else lines.push(`- ${id} is not on the board, so merging closes nothing for it.`);
  }
  if (report.key_read && !report.commits_read && report.pull_request !== null) {
    lines.push(
      '',
      "Only the title was read: this checkout does not have the pull request's commits. Check it out with `fetch-depth: 0` in the workflow.",
    );
  }

  lines.push('');
  const { findings, errors, warnings } = report.doctor;
  if (findings.length === 0) {
    lines.push('The doctor found nothing wrong with the board.');
  } else {
    const counts = [
      ...(errors > 0 ? [plural(errors, 'error')] : []),
      ...(warnings > 0 ? [plural(warnings, 'warning')] : []),
    ].join(' and ');
    lines.push(
      errors > 0
        ? `The doctor found ${counts} on the board, so this check fails until they are fixed. \`clara doctor --fix\` fixes many of them.`
        : `The doctor found ${counts} on the board. None of them fails this check.`,
      '',
      '| | Where | Problem | What to do |',
      '|---|---|---|---|',
      ...findings.map(
        (finding) =>
          `| ${finding.severity === 'error' ? 'Error' : 'Warning'} | ${finding.path === undefined ? '' : markdownCode(`${board}/${finding.path}`)} | ${markdownText(finding.message)} | ${markdownText(finding.hint)} |`,
      ),
    );
  }
  lines.push(
    '',
    `<sub>Clara ${markdownText(VERSION)}${report.head === null ? '' : `, on ${markdownCode(short(report.head))}`}</sub>`,
  );
  return `${lines.join('\n')}\n`;
}

/** Updates the Action's comment on the pull request, or adds it when there is none yet. */
async function keepComment(
  api: GitHubApi,
  repository: string,
  number: number,
  body: string,
): Promise<'created' | 'updated' | 'unchanged'> {
  for (let page = 1; page <= COMMENT_PAGES; page += 1) {
    const parsed = commentList.safeParse(
      await api.call(
        'GET',
        `/repos/${repository}/issues/${number}/comments?per_page=100&page=${page}`,
      ),
    );
    if (!parsed.success) {
      throw fail(
        'GITHUB_ERROR',
        `GitHub's list of the comments on pull request #${number} is not what Clara expected.`,
        'Run the workflow again; if it keeps failing, see https://www.githubstatus.com.',
      );
    }
    // Only a bot's comment: a person's that happens to start with the marker stays theirs.
    const mine = parsed.data.find(
      (comment) => comment.user?.type === 'Bot' && comment.body?.startsWith(VALIDATE_MARKER),
    );
    if (mine !== undefined) {
      if (mine.body === body) return 'unchanged';
      await api.call('PATCH', `/repos/${repository}/issues/comments/${mine.id}`, { body });
      return 'updated';
    }
    if (parsed.data.length < 100) break;
  }
  await api.call('POST', `/repos/${repository}/issues/${number}/comments`, { body });
  return 'created';
}

export async function validate(context: Context, run: ActionsRun): Promise<number> {
  const pr = pullRequest(run);
  const board = boardFolder(context);
  const doctor = (
    await context.call<{ findings: Finding[]; errors: number; warnings: number }>(
      findOperation('doctor.check') as AnyOperation,
      {},
    )
  ).value;

  let key: string | undefined;
  try {
    key = (await loadBoard(context.session().storage)).config.key;
  } catch (error) {
    // The doctor says what is wrong with the settings; the tickets cannot be found without them.
    if (!isClaraError(error)) throw error;
  }

  let commits: GitCommit[] | undefined = [];
  const named: Named[] = [];
  if (pr !== undefined && key !== undefined) {
    commits = commitsBetween(context.place.root, pr.base.sha, pr.head.sha);
    for (const [id, where] of namedIds(pr.title, commits ?? [], key)) {
      named.push(await lookUp(context, id, where));
    }
  }

  const report: Validated = {
    pull_request: pr?.number ?? null,
    head: pr?.head.sha ?? null,
    named,
    commits_read: commits !== undefined,
    key_read: key !== undefined,
    doctor: { findings: doctor.findings, errors: doctor.errors, warnings: doctor.warnings },
    comment: 'not posted',
  };
  const markdown = validateMarkdown(report, key, board);

  const log: string[] = [];
  if (pr === undefined) {
    report.comment_note = 'This run is not for a pull request.';
  } else if (pr.head.repo?.full_name !== pr.base.repo.full_name) {
    report.comment_note =
      "A pull request from a fork gets a token that cannot comment, so the job's summary holds the report.";
  } else if (run.token === undefined) {
    report.comment_note = "The Action has no token, so the job's summary holds the report.";
  } else {
    try {
      report.comment = await keepComment(
        gitHubApi(run.api, run.token),
        run.repository,
        pr.number,
        markdown,
      );
    } catch (error) {
      // The board's health is what the check is for: a comment GitHub refused is a warning.
      if (!isClaraError(error) || error.code !== 'GITHUB_ERROR') throw error;
      report.comment_note = `The comment was not posted: ${error.message}`;
      log.push(annotation('warning', `${report.comment_note} ${error.hint}`));
    }
  }

  addSummary(run, markdown);
  const closes = named.filter((entry) => entry.outcome === 'closes').map((entry) => entry.id);
  setOutput(run, 'closes', closes.join(' '));
  setOutput(run, 'errors', String(doctor.errors));

  if (context.globals.json) {
    context.json(report);
    return doctor.errors > 0 ? 1 : 0;
  }
  for (const finding of doctor.findings) {
    log.push(
      annotation(
        finding.severity,
        `${finding.message} ${finding.hint}`.trim(),
        finding.path === undefined ? undefined : `${board}/${finding.path}`,
      ),
    );
  }
  if (pr !== undefined) {
    log.push(
      closes.length > 0
        ? `Pull request #${pr.number} closes ${closes.join(', ')}.`
        : `Pull request #${pr.number} closes no ticket.`,
    );
  }
  log.push(
    doctor.findings.length === 0
      ? 'The board is healthy.'
      : `The doctor found ${plural(doctor.errors, 'error')} and ${plural(doctor.warnings, 'warning')}.`,
  );
  if (report.comment !== 'not posted') {
    log.push(`Comment on pull request #${pr?.number}: ${report.comment}.`);
  } else if (report.comment_note !== undefined && pr !== undefined) {
    log.push(report.comment_note);
  }
  context.out(log);
  return doctor.errors > 0 ? 1 : 0;
}
