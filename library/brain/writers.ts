/**
 * Which paths of `.clara` are notes, and who may write each as free text (D-165). Apart from the
 * rest of the vault, so the page can ask it without carrying the parser; the server asks the
 * same function before every write.
 */

/** Folders whose files are not notes: the log, pasted files, saved views and ticket templates. */
const NOT_NOTES = ['activity/', 'attachments/', 'templates/', 'views/', '.local/', '.cache/'];

/** Folders whose files the board writes through its own operations, never as free text. */
const BOARD_FOLDERS = ['tickets/', 'archive/', 'sprints/', 'releases/'];

/**
 * Agent profiles say what an agent may run, so only a person changes them, by hand in an editor
 * (FORMAT.md): never through a note an agent could write.
 */
const BY_HAND = ['agents/'];

/** Folders where an agent proposes a draft instead of writing (D10). */
const DRAFT_FOLDERS = ['playbooks/', 'docs/decisions/'];

/**
 * Notes every chat reads as the project's own words: the brief and the conventions. Only people
 * write them, so one chat cannot put words in front of every other.
 */
const PEOPLE_ONLY = ['idea.md', 'docs/conventions.md'];

/**
 * Notes the board reads by their fixed name: the brief, the conventions, the status, and the
 * wiki's index and log. They are edited in place; renamed or deleted, the board loses them.
 */
const FIXED_NAMES = ['idea.md', 'docs/conventions.md', 'docs/status.md', 'index.md', 'log.md'];

/** Why a note may not be renamed or deleted, or undefined when it may. */
export function moveRefusal(path: string): string | undefined {
  return FIXED_NAMES.includes(path.toLowerCase())
    ? 'the board reads it by that name, so it is edited in place and never moved or deleted'
    : undefined;
}

/** Whether a board path is a note of the vault. */
export function isNotePath(path: string): boolean {
  // A disk that ignores case, as a Mac's does, reads `Activity/` as `activity/`.
  const lower = path.toLowerCase();
  // `@repo/` and `@code/` are the repository's own files (D-170), never a file of the board.
  return (
    lower.endsWith('.md') &&
    !lower.startsWith('@') &&
    !NOT_NOTES.some((prefix) => lower.startsWith(prefix))
  );
}

/** Who may write a note at a path as free text, and if not, why. */
export function writeRefusal(path: string, isAgent: boolean): string | undefined {
  if (path.startsWith('@')) {
    return 'it is a file of the repository, which the brain reads and never writes';
  }
  if (!isNotePath(path))
    return 'it is not a note: only Markdown files outside the board’s own data are';
  const lower = path.toLowerCase();
  if (BOARD_FOLDERS.some((prefix) => lower.startsWith(prefix))) {
    return 'tickets, sprints and releases change through their own commands, which keep the log';
  }
  if (BY_HAND.some((prefix) => lower.startsWith(prefix))) {
    return 'agent profiles say what an agent may run, so a person edits them by hand';
  }
  if (isAgent && DRAFT_FOLDERS.some((prefix) => lower.startsWith(prefix))) {
    return 'an agent proposes playbooks and decisions as drafts a person accepts';
  }
  if (isAgent && PEOPLE_ONLY.includes(lower)) {
    return 'the brief and the conventions are the people’s words, which every chat reads';
  }
  return undefined;
}
