/**
 * The rules that make the board follow its repository (D12, D-129). Pure: what git says and
 * what the board already recorded go in, what to record now comes out; `sync.apply` writes it.
 *
 * - A commit links to every ticket its message names, written as the board writes ids
 *   (`APP-12`). A branch links to every ticket its name holds, in any case (`app-12-login`).
 * - A commit on the base branch whose message says `closes APP-12`, `fixes APP-12` or
 *   `resolves APP-12` (any form of the word GitHub knows, in any case) moves the ticket to
 *   done, credited to who merged it: the committer of the commit that brought it onto the
 *   base branch's own line, or its author when GitHub's website made that commit.
 * - A commit made before its ticket existed is not about it: the id belonged to something
 *   else, such as the tracker a team used before. A clock may run an hour slow.
 * - Each commit, branch and closing commit is recorded once, so sync can run any number of
 *   times, and a ticket a person reopens is not closed again by the same commit.
 * - A commit whose subject starts `clara:` is the board's own record of what happened, as sync
 *   and the hosted app write it, so it neither links nor closes anything.
 * - A revert closes nothing: git's message for it quotes the commit it undoes, closing words
 *   and all, and undoing work never finishes a ticket. It still links to the tickets it names.
 */
import type { GitBranch, GitCommit } from '../model/history.js';
import { boardName } from '../model/ids.js';
import type { Event, Status, Ticket } from '../model/types.js';

/** How far a commit's clock may run behind the board's before it counts as older than a ticket. */
export const CLOCK_SLACK_MS = 60 * 60 * 1000;
/** GitHub's own address: the committer of every merge made on its website. */
export const GITHUB_WEB_FLOW = 'noreply@github.com';
/** New commits linked to one ticket in one sync, newest first; the next sync links the rest. */
export const LINKS_PER_SYNC = 200;
const SUBJECT_CHARS = 200;
const NAME_CHARS = 100;

/** A closing word right before an id, as GitHub reads `Fixes: #12` or `closes #12`. */
const CLOSING_WORD = /(?:^|[^A-Za-z0-9])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+$/i;
/** The longest closing word with its colon, and room for the spaces after it. */
const CLOSING_REACH = 24;

function idPattern(key: string, flags: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9])${key}-([1-9][0-9]{0,8})(?![A-Za-z0-9_])`, flags);
}

/** Whether a commit is the board's own, as `clara: sync, APP-12 done` is. */
export function isBoardCommit(message: string): boolean {
  return /^clara:/.test(message);
}

/**
 * Whether a commit undoes another, by the message `git revert` and GitHub's Revert button
 * write: a subject `Revert "…"`, or a body saying `This reverts commit <sha>`.
 */
export function isRevert(message: string): boolean {
  return /^Revert "/.test(message) || /^This reverts commit [0-9a-f]{7,64}\b/m.test(message);
}

function unique(ids: Iterable<string>): string[] {
  return [...new Set(ids)];
}

/** The ids a commit message names, written as the board writes them: `APP-12`, not `app-12`. */
export function idsInMessage(message: string, key: string): string[] {
  return unique([...message.matchAll(idPattern(key, 'g'))].map((match) => match[0]));
}

/** The ids a branch name holds, in any case: branch names are lowercase by habit. */
export function idsInBranch(name: string, key: string): string[] {
  return unique([...name.matchAll(idPattern(key, 'gi'))].map((match) => `${key}-${match[1]}`));
}

/** The ids a message closes: each one named straight after a closing word. */
export function idsClosed(message: string, key: string): string[] {
  const closed: string[] = [];
  for (const match of message.matchAll(idPattern(key, 'g'))) {
    const start = Math.max(0, match.index - CLOSING_REACH);
    let before = message.slice(start, match.index);
    // The tail of a longer word, cut where the look back starts, is not a word of its own.
    if (/[A-Za-z0-9]/.test(message[start - 1] ?? '')) before = before.replace(/^[A-Za-z0-9]+/, '');
    if (CLOSING_WORD.test(before)) closed.push(match[0]);
  }
  return unique(closed);
}

/**
 * Who merged the commit that landed on the base branch, as a board name: its committer, or its
 * author when GitHub's website made it, since that is who pressed the button. Undefined when
 * the name cannot be one.
 */
export function mergedBy(landing: GitCommit): string | undefined {
  const web = landing.committer.email.trim().toLowerCase() === GITHUB_WEB_FLOW;
  return boardName((web ? landing.author : landing.committer).name);
}

export interface LinkedCommit {
  sha: string;
  /** The first line of its message. */
  subject: string;
  at: string;
  /** Its author's name as git has it. */
  author: string;
}

export interface SyncChange {
  ticket: string;
  /** Commits newly linked, newest first. */
  commits: LinkedCommit[];
  /** Branches newly linked. */
  branches: string[];
  /** Commits that close the ticket, seen on the base branch for the first time. */
  landed: string[];
  /** Set when this sync moves the ticket to done. */
  close?: {
    from: Status;
    /** The commit whose message closes the ticket. */
    commit: string;
    /** The merge that brought it onto the base branch, when that is another commit. */
    merge?: string;
    /** Who merged, as a board name; undefined when git's name for them cannot be one. */
    by?: string;
  };
}

export interface SyncFacts {
  key: string;
  /** The board's tickets that are not archived. */
  tickets: ReadonlyMap<string, Ticket>;
  /** The board's log, without what was undone. */
  events: readonly Event[];
  branches: readonly GitBranch[];
  /** Commits on any branch that name a ticket, newest first. */
  naming: readonly GitCommit[];
  /** Of those, the ones on the base branch. */
  onBase: readonly GitCommit[];
  /** The commit on the base branch's own line that brought `sha` in, or undefined. */
  landing(sha: string): GitCommit | undefined;
}

interface Known {
  commits: Set<string>;
  branches: Set<string>;
  landed: Set<string>;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

/** What earlier syncs recorded, by ticket. */
export function knownLinks(events: readonly Event[]): Map<string, Known> {
  const known = new Map<string, Known>();
  for (const event of events) {
    if (event.kind !== 'synced' || event.ticket === undefined) continue;
    let entry = known.get(event.ticket);
    if (entry === undefined) {
      entry = { commits: new Set(), branches: new Set(), landed: new Set() };
      known.set(event.ticket, entry);
    }
    const commits = Array.isArray(event.data?.commits) ? event.data.commits : [];
    for (const commit of commits) {
      const sha = (commit as { sha?: unknown } | null)?.sha;
      if (typeof sha === 'string') entry.commits.add(sha);
    }
    for (const name of strings(event.data?.branches)) entry.branches.add(name);
    for (const sha of strings(event.data?.landed)) entry.landed.add(sha);
  }
  return known;
}

/** The commits a ticket's code view shows; the rest are counted. */
export const CODE_SHOWN = 20;

export interface TicketCode {
  /** The newest commits linked to the ticket, newest first, at most `CODE_SHOWN`. */
  commits: LinkedCommit[];
  /** How many commits are linked in all. */
  commit_count: number;
  /** Branches linked to the ticket, by name. */
  branches: string[];
}

/** What syncs linked to one ticket: the code a person reads beside it (D12). */
export function codeOf(events: readonly Event[], id: string): TicketCode {
  const commits = new Map<string, LinkedCommit>();
  const branches = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'synced' || event.ticket !== id) continue;
    for (const item of Array.isArray(event.data?.commits) ? event.data.commits : []) {
      const commit = item as Partial<LinkedCommit> | null;
      if (typeof commit?.sha !== 'string' || commits.has(commit.sha)) continue;
      commits.set(commit.sha, {
        sha: commit.sha,
        subject: typeof commit.subject === 'string' ? commit.subject : '',
        at: typeof commit.at === 'string' ? commit.at : '',
        author: typeof commit.author === 'string' ? commit.author : '',
      });
    }
    for (const name of strings(event.data?.branches)) branches.add(name);
  }
  const newest = [...commits.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || 0);
  return {
    commits: newest.slice(0, CODE_SHOWN),
    commit_count: newest.length,
    branches: [...branches].sort((a, b) => a.localeCompare(b)),
  };
}

function firstLine(message: string): string {
  return (message.split('\n')[0] ?? '').trim().slice(0, SUBJECT_CHARS);
}

function idNumber(id: string): number {
  return Number(id.slice(id.lastIndexOf('-') + 1));
}

/** What sync records now: one change for each ticket git says something new about. */
export function syncChanges(facts: SyncFacts): SyncChange[] {
  const known = knownLinks(facts.events);
  const none: Known = { commits: new Set(), branches: new Set(), landed: new Set() };
  const changes = new Map<string, SyncChange>();
  const change = (id: string): SyncChange => {
    let entry = changes.get(id);
    if (entry === undefined) {
      entry = { ticket: id, commits: [], branches: [], landed: [] };
      changes.set(id, entry);
    }
    return entry;
  };
  // A commit or a branch older than the ticket is about whatever had its id before.
  const about = (ticket: Ticket, at: string) =>
    Date.parse(at) >= Date.parse(ticket.created) - CLOCK_SLACK_MS;

  for (const commit of facts.naming) {
    if (isBoardCommit(commit.message)) continue;
    for (const id of idsInMessage(commit.message, facts.key)) {
      const ticket = facts.tickets.get(id);
      if (ticket === undefined || !about(ticket, commit.at)) continue;
      if ((known.get(id) ?? none).commits.has(commit.sha)) continue;
      const entry = change(id);
      if (entry.commits.length >= LINKS_PER_SYNC) continue;
      entry.commits.push({
        sha: commit.sha,
        subject: firstLine(commit.message),
        at: commit.at,
        author: commit.author.name.trim().slice(0, NAME_CHARS),
      });
    }
  }

  for (const branch of facts.branches) {
    for (const id of idsInBranch(branch.name, facts.key)) {
      const ticket = facts.tickets.get(id);
      if (ticket === undefined || !about(ticket, branch.at)) continue;
      if ((known.get(id) ?? none).branches.has(branch.name)) continue;
      change(id).branches.push(branch.name);
    }
  }

  // Oldest first, so the first merge that closed a ticket is the one credited.
  for (const commit of [...facts.onBase].reverse()) {
    if (isBoardCommit(commit.message) || isRevert(commit.message)) continue;
    for (const id of idsClosed(commit.message, facts.key)) {
      const ticket = facts.tickets.get(id);
      if (ticket === undefined || !about(ticket, commit.at)) continue;
      if ((known.get(id) ?? none).landed.has(commit.sha)) continue;
      const landing = facts.landing(commit.sha);
      if (landing === undefined) continue;
      const entry = change(id);
      entry.landed.push(commit.sha);
      // An epic follows its tickets (rule 10), and a ticket done already stays as it is.
      if (entry.close !== undefined || ticket.status === 'done' || ticket.type === 'epic') continue;
      const by = mergedBy(landing);
      entry.close = {
        from: ticket.status,
        commit: commit.sha,
        ...(landing.sha !== commit.sha && { merge: landing.sha }),
        ...(by !== undefined && { by }),
      };
    }
  }

  return [...changes.values()]
    .filter((entry) => entry.commits.length + entry.branches.length + entry.landed.length > 0)
    .sort((a, b) => idNumber(a.ticket) - idNumber(b.ticket));
}
