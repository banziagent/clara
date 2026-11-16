/**
 * What sync reads of the repository a board lives in (D12, D-129): the branches here and the
 * commits whose messages name a ticket. Reading it takes git and a checkout, so a session has
 * it only where both are (`RepoReader.history`); the hosted app has neither, and says so.
 */

export interface GitPerson {
  name: string;
  email: string;
}

export interface GitCommit {
  /** The commit's full id. */
  sha: string;
  /** The whole message as written, cut at `MESSAGE_CHARS`. */
  message: string;
  author: GitPerson;
  /** Who made the commit: on a merge, who merged; on GitHub's web flow, GitHub itself. */
  committer: GitPerson;
  /** When it was made, the committer's date, as an ISO time. */
  at: string;
}

export interface GitBranch {
  /** The branch's name without its remote: `app-12-login` for `origin/app-12-login`. */
  name: string;
  /** When its newest commit was made, as an ISO time. */
  at: string;
}

/** Characters of a message read: any title and the body under it, never a whole changelog. */
export const MESSAGE_CHARS = 20_000;

/** Commits read in one pass, newest first; older ones wait for a history that has fewer. */
export const COMMITS_READ = 20_000;

/** The questions sync asks git. Each answers undefined when this checkout cannot tell. */
export interface GitHistory {
  /** Every branch here, local or fetched, once by name. */
  branches(): GitBranch[] | undefined;
  /** Commits on any branch, local or fetched, whose message names a ticket of `key`. */
  naming(key: string): GitCommit[] | undefined;
  /** The same, of only the commits that are on the base branch, local or fetched. */
  onBase(base: string, key: string): GitCommit[] | undefined;
  /**
   * The commit on the base branch's own line, its first parents, that brought `sha` in: the
   * commit itself when it was made there, or the merge that brought its branch in.
   */
  landing(base: string, sha: string): GitCommit | undefined;
}
