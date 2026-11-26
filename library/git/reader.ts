/**
 * The repository a board lives in, read for review (D-115): what a ticket's branch changes,
 * through the same git calls `clara review` makes; and for sync (D-129), its branches and the
 * commits that name a ticket. Nothing is written and nothing is fetched.
 */
import type { BranchChanges, RepoReader } from '../model/changes.js';
import { branchDiff, diffStat } from './branch.js';
import { gitHistory } from './history.js';
import { repoSources } from './sources.js';
import { baseCommit, branchExists } from './worktree.js';

/** Reads the checkout at `root`, with the board in the folder `dir`. */
export function gitRepoReader(root: string, dir?: string): RepoReader {
  return {
    history: gitHistory(root),
    sources: repoSources(root, dir),
    async changes(base, branch, limit): Promise<BranchChanges | undefined> {
      try {
        if (!branchExists(root, branch)) return undefined;
        const from = baseCommit(root, base);
        if (from === undefined) return undefined;
        const files = diffStat(root, from, branch);
        if (files === undefined) return undefined;
        // A limit of 0 asks for the files alone, so the diff is not read at all. A diff too big
        // for git's output to be read whole is shown as cut, with nothing in it: the files and
        // their counts still say what changed.
        const diff =
          limit === 0
            ? { text: '', cut: files.length > 0 }
            : (branchDiff(root, from, branch, limit) ?? { text: '', cut: true });
        return { base, branch, files, diff };
      } catch {
        // Not a git repository, or git is not there.
        return undefined;
      }
    },
  };
}
