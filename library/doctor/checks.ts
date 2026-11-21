/**
 * What `clara doctor` looks for. Every check is a pure function of the board as read, so the
 * same rules run in the CLI, in a GitHub Action on a pull request and in the browser. The
 * fixes live with the operations (`ops/doctor.ts`), because they write.
 *
 * The problems doctor exists for are the ones a merge or a hand edit leaves behind: Clara's
 * own operations never cause them, and the property tests hold it to that.
 */
import { unknownSettings } from '../format/config.js';
import { effectiveEvents } from '../log/log.js';
import { compareWithReplay, type ReplayMismatch, replay, type TicketState } from '../log/replay.js';
import { ticketNumber } from '../model/ids.js';
import { unknownNotifyEvents } from '../model/notify.js';
import type { Config, Event, FileProblem, Release, Sprint, Ticket } from '../model/types.js';
import { isStale } from '../rules/claims.js';
import { findDependencyCycle, findParentCycle } from '../rules/deps.js';
import { epicChildren, epicTarget } from '../rules/epics.js';
import { isUsableRank } from '../rules/rank.js';

export const FINDING_CODES = [
  'merge_conflict',
  'duplicate_id',
  'unreadable_file',
  'replay_mismatch',
  'stale_claim',
  'dangling_reference',
  'dependency_cycle',
  'epic_status',
  'routine_twice',
  'rank',
  'git_setup',
  'unknown_setting',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

/** One thing doctor found. */
export interface Finding {
  code: FindingCode;
  /** An error loses or hides work until it is fixed; a warning is worth a look. */
  severity: 'error' | 'warning';
  message: string;
  /** What a person can do about it. */
  hint: string;
  path?: string;
  ticket?: string;
  /** What `clara doctor --fix` does about it. Absent when it is a person's call. */
  fix?: string;
}

/** A file with git conflict markers in it. */
export interface ConflictedFile {
  path: string;
  /** What kind of record lives there. */
  kind: 'ticket' | 'log' | 'other';
}

/** The board as doctor sees it. */
export interface DoctorInput {
  config: Config;
  tickets: ReadonlyMap<string, Ticket>;
  archived: ReadonlyMap<string, Ticket>;
  sprints: ReadonlyMap<string, Sprint>;
  releases: ReadonlyMap<string, Release>;
  /** Files Clara could not read, from the board and from the log. */
  problems: readonly FileProblem[];
  /** The whole log, oldest first, undone events included. */
  events: readonly Event[];
  conflicts: readonly ConflictedFile[];
  /** The text of `.gitignore` and `.gitattributes` inside `.clara`, or null when missing. */
  gitignore: string | null;
  gitattributes: string | null;
  now: Date;
}

// -----------------------------------------------------------------------------------------
// Ids handed out twice
// -----------------------------------------------------------------------------------------

/** The `created` events a `renumbered` event moved to a new id. */
export function rehomedCreations(events: readonly Event[]): Set<string> {
  const moved = new Set<string>();
  for (const event of events) {
    const from = event.data?.event;
    if (event.kind === 'renumbered' && typeof from === 'string') moved.add(from);
  }
  return moved;
}

/** A ticket id that two `created` events both used: two branches made the same number. */
export interface DuplicateCreation {
  ticket: string;
  /** The creations still using the id, oldest first. */
  events: Event[];
}

/** The `created` events still using each ticket id, oldest first; renumbered ones are not. */
export function creationsById(events: readonly Event[]): Map<string, Event[]> {
  const effective = effectiveEvents(events);
  const moved = rehomedCreations(effective);
  const byTicket = new Map<string, Event[]>();
  for (const event of effective) {
    if (event.kind !== 'created' || event.ticket === undefined || moved.has(event.id)) continue;
    const list = byTicket.get(event.ticket) ?? [];
    list.push(event);
    byTicket.set(event.ticket, list);
  }
  for (const list of byTicket.values()) {
    list.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1));
  }
  return byTicket;
}

export function duplicateCreations(events: readonly Event[]): DuplicateCreation[] {
  return [...creationsById(events)]
    .filter(([, list]) => list.length > 1)
    .map(([ticket, list]) => ({ ticket, events: list }))
    .sort((a, b) => (a.ticket < b.ticket ? -1 : 1));
}

/**
 * Which of the creations still using a ticket's id made this version of it: the one at the
 * moment the ticket says it was made. Two branches can make one number in the same second, and
 * then the moment cannot tell them apart, but the title the creation recorded can. Undefined
 * when it cannot either: the ticket was renamed since, or both were made with one title.
 */
export function creationOf(creations: readonly Event[], ticket: Ticket): Event | undefined {
  const made = creations.filter((event) => event.ts === ticket.created);
  if (made.length <= 1) return made[0];
  const own = made.filter((event) => event.data?.title === ticket.title);
  return own.length === 1 ? own[0] : undefined;
}

/** A created event's title in quotes, or "a ticket" when it records none. */
export function titleOf(event: Event): string {
  const title = event.data?.title;
  return typeof title === 'string' ? `"${title}"` : 'a ticket';
}

function checkDuplicates(input: DoctorInput, conflicted: ReadonlySet<string>): Finding[] {
  const findings: Finding[] = [];
  for (const duplicate of duplicateCreations(input.events)) {
    const id = duplicate.ticket;
    // A conflicted file holds both tickets; the conflict finding covers it.
    if (conflicted.has(`tickets/${id}.md`) || conflicted.has(`archive/${id}.md`)) continue;
    const file = input.tickets.get(id) ?? input.archived.get(id);
    const kept = file && creationOf(duplicate.events, file);
    const who = duplicate.events.map((event) => `${titleOf(event)} by ${event.actor}`);
    findings.push({
      code: 'duplicate_id',
      severity: 'error',
      ticket: id,
      message: `${id} was created twice, on two branches: ${who.join(' and ')}. Only one has a file.`,
      hint:
        file !== undefined && kept === undefined
          ? `Both were made in the same second and the file no longer says which it is. Make the other again with \`clara add\`.`
          : 'Both branches made the same number before they were merged.',
      ...(kept
        ? {
            fix: `Gives the ticket without a file a new number and rebuilds it from the log, where its description and later changes are not kept.`,
          }
        : {}),
    });
  }
  return findings;
}

// -----------------------------------------------------------------------------------------
// The rest
// -----------------------------------------------------------------------------------------

function checkConflicts(input: DoctorInput): Finding[] {
  return input.conflicts.map((file): Finding => {
    const base = { code: 'merge_conflict' as const, severity: 'error' as const, path: file.path };
    if (file.kind === 'log') {
      return {
        ...base,
        message: `${file.path} has git conflict markers in it.`,
        hint: 'The activity log should merge by itself. Check that `.clara/.gitattributes` says `activity/*.jsonl merge=union`.',
        fix: 'Keeps the events from both sides, each once.',
      };
    }
    if (file.kind === 'ticket') {
      return {
        ...base,
        message: `${file.path} has git conflict markers in it.`,
        hint: 'Two branches changed this ticket, or both made a ticket with this number.',
        fix: 'Two different tickets: keeps the older under this number and gives the newer the next free one. One ticket changed twice: keeps the newer version, with status, assignee and sprint from the log.',
      };
    }
    return {
      ...base,
      message: `${file.path} has git conflict markers in it.`,
      hint: 'Open it, keep the lines you want, and remove the marker lines.',
    };
  });
}

function checkProblems(input: DoctorInput, conflicted: ReadonlySet<string>): Finding[] {
  return input.problems
    .filter((problem) => !conflicted.has(problem.path))
    .map((problem) => ({
      code: 'unreadable_file' as const,
      severity: 'error' as const,
      path: problem.path,
      message: problem.message,
      hint: problem.hint,
    }));
}

function describeMismatch(mismatch: ReplayMismatch): string {
  const id = mismatch.ticket;
  switch (mismatch.field) {
    case 'missing_in_log':
      return `${id} has a file but the log never created it.`;
    case 'missing_on_disk':
      return `The log has ${id}, but its file is gone.`;
    default: {
      const file = mismatch.file ?? 'nothing';
      const log = mismatch.log ?? 'nothing';
      return `${id}: the file says ${mismatch.field} is ${file}, the log says ${log}.`;
    }
  }
}

/** Where the files and the log disagree, on the board as given. */
export function replayMismatches(
  tickets: ReadonlyMap<string, Ticket>,
  archived: ReadonlyMap<string, Ticket>,
  events: readonly Event[],
): ReplayMismatch[] {
  const current = [
    ...[...tickets.values()].map((ticket) => ({ ...stateOf(ticket), archived: false })),
    ...[...archived.values()].map((ticket) => ({ ...stateOf(ticket), archived: true })),
  ];
  return compareWithReplay(current, replay(events));
}

function stateOf(ticket: Ticket): Omit<TicketState, 'archived'> {
  const state: Omit<TicketState, 'archived'> = { id: ticket.id, status: ticket.status };
  if (ticket.assignee !== undefined) state.assignee = ticket.assignee;
  if (ticket.sprint !== undefined) state.sprint = ticket.sprint;
  if (ticket.points !== undefined) state.points = ticket.points;
  return state;
}

function checkReplay(input: DoctorInput, skip: ReadonlySet<string>): Finding[] {
  const byTicket = new Map<string, ReplayMismatch[]>();
  for (const mismatch of replayMismatches(input.tickets, input.archived, input.events)) {
    if (skip.has(mismatch.ticket)) continue;
    const list = byTicket.get(mismatch.ticket) ?? [];
    list.push(mismatch);
    byTicket.set(mismatch.ticket, list);
  }
  return [...byTicket].map(([ticket, mismatches]) => ({
    code: 'replay_mismatch' as const,
    severity: 'warning' as const,
    ticket,
    message: mismatches.map(describeMismatch).join(' '),
    hint: 'A file was edited by hand, or a merge kept one side of a change. The board shows the files; history and charts use the log.',
    fix: 'Records what the files say in the log, so the two agree again.',
  }));
}

/**
 * Agent claims with no activity for `stale_after_minutes` (rule 9), or none when the board
 * turned `automations.flag_stale` off: a team whose agents run for hours does not want them
 * flagged, nor released by `doctor --fix`. The `is:stale` filter still finds them.
 */
export function staleClaims(input: Pick<DoctorInput, 'tickets' | 'config' | 'now'>): Ticket[] {
  if (!input.config.automations.flag_stale) return [];
  return [...input.tickets.values()]
    .filter((ticket) => isStale(ticket, input.config, input.now))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

function checkStale(input: DoctorInput): Finding[] {
  return staleClaims(input).map((ticket) => ({
    code: 'stale_claim' as const,
    severity: 'warning' as const,
    ticket: ticket.id,
    message: `${ticket.assignee} has held ${ticket.id} since ${ticket.updated} with nothing logged for over ${input.config.stale_after_minutes} minutes.`,
    hint: 'The agent may have stopped. Its handoff section says where it got to.',
    fix: 'Releases it back to todo, so another agent or a person can pick it up.',
  }));
}

/**
 * Tickets whose file is there but cannot be read until a person or doctor settles it: it has
 * conflict markers in it or is broken. A reference to one is not dangling, and the log
 * cannot be compared with it.
 */
export function unsettledTickets(input: Pick<DoctorInput, 'problems' | 'conflicts'>): Set<string> {
  const ids = new Set<string>();
  const paths = [...input.problems, ...input.conflicts].map((file) => file.path);
  for (const path of paths) {
    const match = /^(?:tickets|archive)\/([^/]+)\.md$/.exec(path);
    if (match) ids.add(match[1] as string);
  }
  return ids;
}

function checkReferences(input: DoctorInput): Finding[] {
  const findings: Finding[] = [];
  const unreadable = unsettledTickets(input);
  const exists = (id: string) =>
    input.tickets.has(id) || input.archived.has(id) || unreadable.has(id);
  const all = [...input.tickets.values(), ...input.archived.values()].sort((a, b) =>
    a.id < b.id ? -1 : 1,
  );
  for (const ticket of all) {
    const missing: string[] = [];
    const tickets: [string, readonly string[]][] = [
      ['epic', ticket.epic === undefined ? [] : [ticket.epic]],
      ['parent', ticket.parent === undefined ? [] : [ticket.parent]],
      ['depends_on', ticket.depends_on],
      ['links.relates', ticket.links.relates],
      ['links.duplicates', ticket.links.duplicates],
    ];
    for (const [field, ids] of tickets) {
      for (const id of ids) if (!exists(id)) missing.push(`${field} ${id}`);
    }
    if (ticket.sprint !== undefined && !input.sprints.has(ticket.sprint)) {
      missing.push(`sprint ${ticket.sprint}`);
    }
    if (ticket.release !== undefined && !input.releases.has(ticket.release)) {
      missing.push(`release ${ticket.release}`);
    }
    if (missing.length === 0) continue;
    findings.push({
      code: 'dangling_reference',
      severity: 'warning',
      ticket: ticket.id,
      message: `${ticket.id} points at what is not on the board: ${missing.join(', ')}.`,
      hint: `If it is on a branch not merged yet, wait. Otherwise change it with \`clara edit ${ticket.id}\`.`,
    });
  }
  return findings;
}

function checkCycles(input: DoctorInput): Finding[] {
  const lookup = (id: string) => input.tickets.get(id) ?? input.archived.get(id);
  const seen = new Set<string>();
  const findings: Finding[] = [];
  const ids = [...input.tickets.keys()].sort();
  const report = (kind: 'depend on' | 'are parents of', loop: string[] | undefined) => {
    if (loop === undefined) return;
    const members = [...new Set(loop)].sort().join(',');
    if (seen.has(`${kind}:${members}`)) return;
    seen.add(`${kind}:${members}`);
    findings.push({
      code: 'dependency_cycle',
      severity: 'error',
      ticket: loop[0] as string,
      message: `These tickets ${kind} each other in a loop: ${loop.join(' > ')}.`,
      hint:
        kind === 'depend on'
          ? 'None of them can ever be ready. Remove one dependency with `clara link`.'
          : 'Remove one parent with `clara edit`.',
    });
  };
  for (const id of ids) {
    const ticket = input.tickets.get(id) as Ticket;
    report('depend on', findDependencyCycle(id, ticket.depends_on, lookup));
    if (ticket.parent !== undefined) {
      report('are parents of', findParentCycle(id, ticket.parent, lookup));
    }
  }
  return findings;
}

/** Epics whose status no longer follows their tickets (rule 10), with where each belongs. */
export function epicDrift(
  input: Pick<DoctorInput, 'tickets' | 'config'>,
): { epic: Ticket; target: Ticket['status'] }[] {
  if (!input.config.automations.epic_auto_done) return [];
  const drift: { epic: Ticket; target: Ticket['status'] }[] = [];
  for (const ticket of input.tickets.values()) {
    if (ticket.type !== 'epic') continue;
    const target = epicTarget(ticket, epicChildren(ticket.id, input.tickets.values()));
    if (target !== undefined) drift.push({ epic: ticket, target });
  }
  return drift.sort((a, b) => (a.epic.id < b.epic.id ? -1 : 1));
}

function checkEpics(input: DoctorInput): Finding[] {
  return epicDrift(input).map(({ epic, target }) => ({
    code: 'epic_status' as const,
    severity: 'warning' as const,
    ticket: epic.id,
    message:
      target === 'done'
        ? `Every ticket in epic ${epic.id} is done, but the epic is ${epic.status}.`
        : `Epic ${epic.id} is done, but one of its tickets is open again.`,
    hint: 'An epic follows its tickets. A merge can leave it behind.',
    fix: `Moves ${epic.id} to ${target}.`,
  }));
}

/** One routine occurrence with more than one live ticket. */
export interface RoutineTwins {
  origin: string;
  /** The first made, which stays. */
  kept: Ticket;
  /** The others, newest last. */
  extra: Ticket[];
}

/**
 * Routine occurrences given two live tickets: `clara work` on one machine and the Action's
 * schedule on another each made it before seeing the other's, and git kept both, since each
 * ticket is a file of its own. The first made is kept.
 */
export function routineTwins(tickets: ReadonlyMap<string, Ticket>): RoutineTwins[] {
  const byOrigin = new Map<string, Ticket[]>();
  for (const ticket of tickets.values()) {
    if (!ticket.origin?.startsWith('routine:')) continue;
    byOrigin.set(ticket.origin, [...(byOrigin.get(ticket.origin) ?? []), ticket]);
  }
  const twins: RoutineTwins[] = [];
  for (const [origin, made] of byOrigin) {
    if (made.length < 2) continue;
    const [kept, ...extra] = made.sort(
      (a, b) =>
        (a.created < b.created ? -1 : a.created > b.created ? 1 : 0) ||
        ticketNumber(a.id) - ticketNumber(b.id),
    ) as [Ticket, ...Ticket[]];
    twins.push({ origin, kept, extra });
  }
  return twins.sort((a, b) => ticketNumber(a.kept.id) - ticketNumber(b.kept.id));
}

/** A copy nobody has touched: still waiting, held by no one. Only those are archived. */
export function untouched(ticket: Ticket): boolean {
  return (ticket.status === 'todo' || ticket.status === 'backlog') && ticket.assignee === undefined;
}

function checkRoutineTwins(input: DoctorInput): Finding[] {
  return routineTwins(input.tickets).flatMap(({ origin, kept, extra }) =>
    extra.map((ticket) => ({
      code: 'routine_twice' as const,
      severity: 'warning' as const,
      ticket: ticket.id,
      message: `${ticket.id} and ${kept.id} were both made for the same routine occurrence (${origin.slice('routine:'.length)}).`,
      hint: untouched(ticket)
        ? 'Routines ran in two places before either saw the other, and the merge kept both.'
        : `${ticket.id} has been started, so a person decides which to keep: \`clara archive\` the other.`,
      ...(untouched(ticket) && { fix: `Archives ${ticket.id}, the later copy.` }),
    })),
  );
}

/** Tickets whose rank leaves no room to place others next to them. */
export function badRanks(tickets: ReadonlyMap<string, Ticket>): Ticket[] {
  return [...tickets.values()]
    .filter((ticket) => !isUsableRank(ticket.rank))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

function checkRanks(input: DoctorInput): Finding[] {
  const bad = badRanks(input.tickets);
  if (bad.length === 0) return [];
  return [
    {
      code: 'rank',
      severity: 'warning',
      message: `${bad.length} ticket(s) have a rank Clara cannot place others beside: ${bad
        .map((ticket) => ticket.id)
        .join(', ')}.`,
      hint: 'Ranks grow long after many moves between the same two tickets, or were edited by hand.',
      fix: 'Spaces every column out again, keeping its order.',
    },
  ];
}

/** The lines `.gitignore` and `.gitattributes` need, by file. */
export const GIT_LINES = {
  '.gitignore': ['.cache/', '.local/'],
  '.gitattributes': ['activity/*.jsonl merge=union'],
} as const;

/** The lines a git file inside `.clara` is missing. */
export function missingGitLines(path: keyof typeof GIT_LINES, text: string | null): string[] {
  const present = new Set((text ?? '').split('\n').map((line) => line.trim()));
  return GIT_LINES[path].filter((line) => !present.has(line));
}

function checkGit(input: DoctorInput): Finding[] {
  const findings: Finding[] = [];
  const attributes = missingGitLines('.gitattributes', input.gitattributes);
  if (attributes.length > 0) {
    findings.push({
      code: 'git_setup',
      severity: 'warning',
      path: '.gitattributes',
      message: '`.clara/.gitattributes` does not tell git to merge the activity log line by line.',
      hint: 'Without it, two branches that both did work conflict in the log.',
      fix: `Adds \`${attributes.join('`, `')}\`.`,
    });
  }
  const ignore = missingGitLines('.gitignore', input.gitignore);
  if (ignore.length > 0) {
    findings.push({
      code: 'git_setup',
      severity: 'warning',
      path: '.gitignore',
      message: `\`.clara/.gitignore\` does not leave out ${ignore.join(' and ')}.`,
      hint: 'Those folders hold this machine’s cache and undo history, which do not belong in git.',
      fix: `Adds ${ignore.map((line) => `\`${line}\``).join(' and ')}.`,
    });
  }
  return findings;
}

// -----------------------------------------------------------------------------------------
// Settings
// -----------------------------------------------------------------------------------------

/**
 * Keys in `config.json` this Clara does not know. They are kept, because a newer Clara may have
 * written them, so this is a warning and a person's call; but nothing reads them, and a typo
 * such as `revew.mode` leaves the real setting at its default without a word.
 */
function checkSettings(input: DoctorInput): Finding[] {
  const unknown = unknownSettings(input.config).map((setting) => ({
    code: 'unknown_setting' as const,
    severity: 'warning' as const,
    path: 'config.json',
    message: `\`config.json\` has a setting this Clara does not know, \`${setting.name}\`, and nothing reads it.`,
    hint: `${
      setting.meant !== undefined ? `Did you mean \`${setting.meant}\`? ` : ''
    }Remove it with \`clara config ${setting.name} --unset\`, or leave it if a newer Clara wrote it.`,
  }));
  // A name in `notify.on` that is no event is kept, as the board must still load, but no
  // event ever matches it, so the person waiting for that message would wait for ever.
  const events = unknownNotifyEvents(input.config).map(({ target, name, meant }) => ({
    code: 'unknown_setting' as const,
    severity: 'warning' as const,
    path: 'config.json',
    message: `\`notify\` target ${target} waits for \`${name}\`, which is no event Clara records, so it is never sent.`,
    hint: `${
      meant !== undefined ? `Did you mean \`${meant}\`? ` : ''
    }The names it can wait for are listed in docs/FORMAT.md, under \`notify\`.`,
  }));
  return [...unknown, ...events];
}

/** Every finding, errors first, then in a stable order. */
export function diagnose(input: DoctorInput): Finding[] {
  const conflicted = new Set(input.conflicts.map((file) => file.path));
  const duplicates = checkDuplicates(input, conflicted);
  // A ticket whose id is in dispute cannot be compared with the log until that is settled.
  const disputed = unsettledTickets(input);
  for (const finding of duplicates) disputed.add(finding.ticket as string);
  const findings = [
    ...checkConflicts(input),
    ...duplicates,
    ...checkProblems(input, conflicted),
    ...checkCycles(input),
    ...checkReplay(input, disputed),
    ...checkStale(input),
    ...checkEpics(input),
    ...checkRoutineTwins(input),
    ...checkReferences(input),
    ...checkRanks(input),
    ...checkGit(input),
    ...checkSettings(input),
  ];
  const order = (finding: Finding) => (finding.severity === 'error' ? 0 : 1);
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => order(a.finding) - order(b.finding) || a.index - b.index)
    .map(({ finding }) => finding);
}
