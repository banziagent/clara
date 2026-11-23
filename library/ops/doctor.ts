/**
 * `clara doctor`: finds what a merge or a hand edit left behind, and fixes what can be fixed
 * without a person's judgement. The checks are pure (`doctor/checks.ts`); this file reads
 * the board raw where it has to, and writes the fixes as one commit.
 */
import { z } from 'zod';
import {
  badRanks,
  type ConflictedFile,
  creationOf,
  creationsById,
  type DoctorInput,
  diagnose,
  duplicateCreations,
  epicDrift,
  FINDING_CODES,
  type Finding,
  missingGitLines,
  replayMismatches,
  routineTwins,
  staleClaims,
  titleOf,
  unsettledTickets,
  untouched,
} from '../doctor/checks.js';
import { hasConflict, splitConflict, unionOfConflict } from '../doctor/conflict.js';
import { isClaraError } from '../errors.js';
import { isLogPath, parseLog, sortEvents } from '../format/events.js';
import { archivePath, GITATTRIBUTES_PATH, GITIGNORE_PATH, ticketPath } from '../format/paths.js';
import { parseTicket } from '../format/ticket.js';
import { highestAllocated } from '../log/log.js';
import { replay } from '../log/replay.js';
import { formatActor, SYSTEM, ticketId, ticketNumber } from '../model/ids.js';
import type { Event, FileProblem, Ticket } from '../model/types.js';
import { PRIORITIES, STATUSES, TICKET_TYPES } from '../model/types.js';
import { compareRank, lastRank, rankAfter, spacedRanks } from '../rules/rank.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';
import { release } from './workflow.js';

const SYSTEM_ACTOR = formatActor(SYSTEM);

const findingOut = z.object({
  code: z.enum(FINDING_CODES),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
  hint: z.string(),
  path: z.string().optional(),
  ticket: z.string().optional(),
  fix: z.string().optional(),
});

const fixedOut = z.object({
  code: z.enum(FINDING_CODES),
  message: z.string(),
  path: z.string().optional(),
  ticket: z.string().optional(),
});

type Fixed = z.infer<typeof fixedOut>;

// -----------------------------------------------------------------------------------------
// Reading the board the way doctor needs it
// -----------------------------------------------------------------------------------------

interface Conflict extends ConflictedFile {
  text: string;
  tag: string;
}

interface GitFile {
  text: string | null;
  tag: string | null;
}

interface Survey {
  events: Event[];
  problems: FileProblem[];
  conflicts: Conflict[];
  gitignore: GitFile;
  gitattributes: GitFile;
}

function kindOf(path: string): ConflictedFile['kind'] {
  if (isLogPath(path)) return 'log';
  if (/^(?:tickets|archive)\/[^/]+\.md$/.test(path)) return 'ticket';
  return 'other';
}

/**
 * The text with fenced code blocks blanked out. A ticket about merges can quote conflict
 * markers in a code block; git never writes them inside one it did not also open.
 */
export function outsideCode(text: string): string {
  let fence: string | undefined;
  return text
    .split('\n')
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence === undefined && marker !== undefined) {
        fence = marker;
        return '';
      }
      if (fence !== undefined) {
        if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length) {
          fence = undefined;
        }
        return '';
      }
      return line;
    })
    .join('\n');
}

async function readGitFile(tx: Transaction, path: string): Promise<GitFile> {
  const file = await tx.storage.read(path);
  return file === null ? { text: null, tag: null } : { text: file.content, tag: file.tag };
}

async function survey(tx: Transaction): Promise<Survey> {
  const log = await tx.log();
  const problems = [...tx.board.problems, ...log.problems];
  const suspects = new Set(problems.map((problem) => problem.path));
  // Conflict markers in a body leave the front matter readable, so the ticket loads.
  for (const ticket of tx.board.tickets.values()) {
    if (hasConflict(outsideCode(ticket.body))) suspects.add(ticketPath(ticket.id));
  }
  for (const ticket of tx.board.archived.values()) {
    if (hasConflict(outsideCode(ticket.body))) suspects.add(archivePath(ticket.id));
  }
  const conflicts: Conflict[] = [];
  for (const path of [...suspects].sort()) {
    const file = await tx.storage.read(path);
    if (file === null || !hasConflict(file.content)) continue;
    conflicts.push({ path, kind: kindOf(path), text: file.content, tag: file.tag });
  }
  return {
    events: log.events,
    problems,
    conflicts,
    gitignore: await readGitFile(tx, GITIGNORE_PATH),
    gitattributes: await readGitFile(tx, GITATTRIBUTES_PATH),
  };
}

function inputFor(tx: Transaction, found: Survey): DoctorInput {
  return {
    config: tx.config,
    tickets: tx.liveTickets(),
    archived: tx.archivedTickets(),
    sprints: tx.sprints(),
    releases: tx.releases(),
    problems: found.problems,
    events: found.events,
    conflicts: found.conflicts.map(({ path, kind }) => ({ path, kind })),
    gitignore: found.gitignore.text,
    gitattributes: found.gitattributes.text,
    now: tx.now,
  };
}

// -----------------------------------------------------------------------------------------
// Fixes
// -----------------------------------------------------------------------------------------

/**
 * How doctor settled a ticket file with conflict markers: the side it kept, and the fields of
 * the other side that are left to git history. Recorded once per ticket at the end, in the
 * `repaired` event that also says what the file holds.
 */
interface ConflictRepair {
  kept: 'ours' | 'theirs';
  dropped?: string[];
}

type Repairs = Map<string, ConflictRepair>;

interface Fixing {
  tx: Transaction;
  found: Survey;
  fixed: Fixed[];
  repairs: Repairs;
}

function settled(fixing: Fixing, path: string): void {
  fixing.found.conflicts = fixing.found.conflicts.filter((conflict) => conflict.path !== path);
  fixing.found.problems = fixing.found.problems.filter((problem) => problem.path !== path);
}

/** The log's events with those recovered from repaired log files, oldest first, each once. */
function withEvents(events: readonly Event[], more: readonly Event[]): Event[] {
  const byId = new Map<string, Event>();
  for (const event of [...events, ...more]) if (!byId.has(event.id)) byId.set(event.id, event);
  return sortEvents([...byId.values()]);
}

function fixLogs(fixing: Fixing): void {
  for (const conflict of fixing.found.conflicts.filter((file) => file.kind === 'log')) {
    const text = unionOfConflict(conflict.text) as string;
    const parsed = parseLog(text);
    fixing.tx.writeFile(conflict.path, text, conflict.tag);
    fixing.tx.emit('repaired', {
      data: { fix: 'log', path: conflict.path, event_count: parsed.events.length },
    });
    fixing.found.events = withEvents(fixing.found.events, parsed.events);
    settled(fixing, conflict.path);
    fixing.found.problems.push(
      ...parsed.problems.map((problem) => ({
        path: conflict.path,
        message: problem.message,
        hint: 'Fix or delete that line. Every line of the log is one JSON object.',
      })),
    );
    fixing.fixed.push({
      code: 'merge_conflict',
      path: conflict.path,
      message: `Kept the events from both sides of ${conflict.path}: ${parsed.events.length} in all.`,
    });
  }
}

/** The next number no ticket, file or event has used, this transaction's included. */
async function freeId(fixing: Fixing): Promise<string> {
  const key = fixing.tx.config.key;
  const fromTx = ticketNumber(await fixing.tx.nextTicketId());
  const fromLog = highestAllocated(fixing.found.events, key).ticket + 1;
  return ticketId(key, Math.max(fromTx, fromLog));
}

function tryParse(text: string): Ticket | undefined {
  try {
    return parseTicket(text);
  } catch (error) {
    if (isClaraError(error)) return undefined;
    throw error;
  }
}

function stateData(ticket: Ticket, archived: boolean): Record<string, unknown> {
  return {
    to: ticket.status,
    assignee: ticket.assignee ?? null,
    sprint: ticket.sprint ?? null,
    points: ticket.points ?? null,
    archived,
  };
}

function renumberData(ticket: Ticket, oldId: string, archived: boolean, creation?: Event) {
  const data: Record<string, unknown> = {
    old_id: oldId,
    title: ticket.title,
    status: ticket.status,
  };
  if (ticket.assignee !== undefined) data.assignee = ticket.assignee;
  if (ticket.sprint !== undefined) data.sprint = ticket.sprint;
  if (ticket.points !== undefined) data.points = ticket.points;
  if (archived) data.archived = true;
  if (creation !== undefined) data.event = creation.id;
  return data;
}

const REFERENCE_FIELDS = ['epic', 'parent'] as const;

/** Every ticket id a ticket points at: what `renamed` maps, so the two cannot drift apart. */
function referencesOf(ticket: Ticket): string[] {
  const single = REFERENCE_FIELDS.map((field) => ticket[field]).filter(
    (value): value is string => value !== undefined,
  );
  return [...single, ...ticket.depends_on, ...ticket.links.relates, ...ticket.links.duplicates];
}

function renamed(ticket: Ticket, names: ReadonlyMap<string, string>): Ticket {
  const map = (id: string) => names.get(id) ?? id;
  const next: Ticket = {
    ...ticket,
    depends_on: ticket.depends_on.map(map),
    links: { relates: ticket.links.relates.map(map), duplicates: ticket.links.duplicates.map(map) },
  };
  for (const field of REFERENCE_FIELDS) {
    const value = ticket[field];
    if (value !== undefined) next[field] = map(value);
  }
  return next;
}

/** Fields that differ between the version kept and the version set aside. */
function differences(kept: Ticket, other: Ticket): string[] {
  const keys = new Set([...Object.keys(kept), ...Object.keys(other)]);
  keys.delete('updated');
  return [...keys]
    .filter(
      (key) =>
        JSON.stringify(kept[key as keyof Ticket]) !== JSON.stringify(other[key as keyof Ticket]),
    )
    .sort();
}

/**
 * Two versions of one ticket: keep the newer, then take status, assignee, sprint and points
 * from the log, which saw both branches' changes in the order they happened.
 */
function mergeVersions(ours: Ticket, theirs: Ticket, events: readonly Event[]) {
  const side: 'ours' | 'theirs' = theirs.updated > ours.updated ? 'theirs' : 'ours';
  const [newer, older] = side === 'ours' ? [ours, theirs] : [theirs, ours];
  const logged = replay(events).get(newer.id);
  let merged: Ticket = { ...newer };
  if (logged !== undefined) {
    if (logged.status !== newer.status) {
      // Take the status-shaped fields from the side that has the status the log ends on.
      const source = older.status === logged.status ? older : { ...newer, status: logged.status };
      merged = {
        ...merged,
        status: logged.status,
        blocked_reason: source.blocked_reason,
        blocked_question: source.blocked_question,
        started: source.started ?? newer.started,
        completed: source.completed,
      };
    }
    merged.assignee = logged.assignee;
    merged.sprint = logged.sprint;
    merged.points = logged.points;
  }
  for (const key of Object.keys(merged) as (keyof Ticket)[]) {
    if (merged[key] === undefined) delete merged[key];
  }
  return { merged, side, dropped: differences(merged, older) };
}

async function fixTickets(fixing: Fixing): Promise<void> {
  const { tx } = fixing;
  /** Per side of the merge, the numbers that side's tickets moved to. */
  const moved = { ours: new Map<string, string>(), theirs: new Map<string, string>() };
  /** Tickets taken from one side of a conflicted file, by id: their references are that side's. */
  const sided = new Map<string, 'ours' | 'theirs'>();
  const creations = creationsById(fixing.found.events);

  for (const conflict of fixing.found.conflicts.filter((file) => file.kind === 'ticket')) {
    const id = (/([^/]+)\.md$/.exec(conflict.path) as RegExpExecArray)[1] as string;
    const archived = conflict.path.startsWith('archive/');
    const sides = splitConflict(conflict.text);
    const ours = sides && tryParse(sides.ours);
    const theirs = sides && tryParse(sides.theirs);
    if (ours === undefined || theirs === undefined || ours.id !== id || theirs.id !== id) continue;

    // Two creations in the log are two tickets, even when both were made in the same second.
    // With one, the two sides are one ticket that both branches changed.
    const made = creations.get(id) ?? [];
    if (ours.created === theirs.created && made.length < 2) {
      const { merged, side, dropped } = mergeVersions(ours, theirs, fixing.found.events);
      tx.recover(merged, archived ? 'archive' : 'live');
      sided.set(id, side);
      fixing.repairs.set(id, { kept: side, dropped });
      settled(fixing, conflict.path);
      fixing.fixed.push({
        code: 'merge_conflict',
        path: conflict.path,
        ticket: id,
        message:
          dropped.length === 0
            ? `${id}: both sides agreed once the log was applied.`
            : `${id}: kept the newer version (${side}); the other side's ${dropped.join(', ')} ${dropped.length === 1 ? 'is' : 'are'} in git history.`,
      });
      continue;
    }

    // The older keeps the number. Made in the same second, ours keeps it.
    const theirsIsNewer = theirs.created >= ours.created;
    const [older, newer] = theirsIsNewer ? [ours, theirs] : [theirs, ours];
    const side = theirsIsNewer ? 'theirs' : 'ours';
    // The newer's creation, or else the one at its moment that is not the older's. When the log
    // cannot tell two creations apart, both recorded one title, and either will do.
    const olderMade = creationOf(made, older);
    const newerMade =
      creationOf(made, newer) ??
      made.filter((event) => event !== olderMade && event.ts === newer.created).at(-1);
    const next = await freeId(fixing);
    tx.recover(older, archived ? 'archive' : 'live');
    tx.saveTicket({ ...newer, id: next });
    if (archived) tx.place(next, 'archive');
    moved[side].set(id, next);
    sided.set(id, side === 'ours' ? 'theirs' : 'ours');
    sided.set(next, side);
    fixing.repairs.set(id, { kept: side === 'ours' ? 'theirs' : 'ours' });
    tx.emit('renumbered', {
      ticket: next,
      data: renumberData(newer, id, archived, newerMade),
    });
    settled(fixing, conflict.path);
    fixing.fixed.push({
      code: 'duplicate_id',
      path: conflict.path,
      ticket: id,
      message: `${id} was made on both branches. Kept "${older.title}" as ${id} and gave "${newer.title}" the number ${next}.`,
    });
  }

  // A ticket from a known side means that side's tickets by the numbers it points at.
  for (const [id, side] of sided) {
    const ticket = tx.findTicket(id) as Ticket;
    const next = renamed(ticket, moved[side]);
    if (JSON.stringify(next) !== JSON.stringify(ticket)) tx.saveTicket(next);
  }
  const changed = new Set([...moved.ours.keys(), ...moved.theirs.keys()]);
  if (changed.size > 0) {
    // Any other ticket could be from either branch: a person has to say which it meant.
    const pointing = [...tx.liveTickets().values()].filter((ticket) => {
      if (sided.has(ticket.id)) return false;
      return referencesOf(ticket).some((ref) => changed.has(ref));
    });
    if (pointing.length > 0) {
      tx.warn(
        `Check ${pointing.map((ticket) => ticket.id).join(', ')}: they point at a number that now belongs to the older ticket, and may have meant the renumbered one.`,
      );
    }
  }
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

/** A ticket rebuilt from its `created` event, for a duplicate whose file a merge dropped. */
function rebuilt(event: Event, id: string, from: string, rank: string, ts: string): Ticket {
  const data = event.data ?? {};
  const text = (key: string) => {
    const value = data[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const ticket: Ticket = {
    id,
    title: text('title') ?? `Ticket made as ${from}`,
    type: isOneOf(TICKET_TYPES, data.type) ? data.type : 'task',
    status: isOneOf(STATUSES, data.status) ? data.status : 'todo',
    priority: isOneOf(PRIORITIES, data.priority) ? data.priority : 'p2',
    labels: [],
    depends_on: [],
    links: { relates: [], duplicates: [] },
    rank,
    created: event.ts,
    updated: ts,
    body: `Rebuilt by \`clara doctor\` from the activity log. This ticket was created as ${from} by ${event.actor} on a branch that also used that number, and its file was lost in the merge. Its description and later changes were not in the log.\n`,
  };
  const assignee = text('assignee');
  const sprint = text('sprint');
  const epic = text('epic');
  if (assignee !== undefined) ticket.assignee = assignee;
  if (sprint !== undefined) ticket.sprint = sprint;
  if (epic !== undefined) ticket.epic = epic;
  if (typeof data.points === 'number') ticket.points = data.points;
  return ticket;
}

async function fixLostDuplicates(fixing: Fixing): Promise<void> {
  const { tx } = fixing;
  const conflicted = new Set(fixing.found.conflicts.map((file) => file.path));
  for (const duplicate of duplicateCreations([...fixing.found.events, ...tx.events])) {
    const id = duplicate.ticket;
    if (conflicted.has(ticketPath(id)) || conflicted.has(archivePath(id))) continue;
    const file = tx.findTicket(id);
    const kept = file && creationOf(duplicate.events, file);
    if (kept === undefined) continue;
    for (const lost of duplicate.events.filter((event) => event !== kept)) {
      const next = await freeId(fixing);
      const rank = rankAfter(lastRank(tx.liveTickets().values())) ?? '';
      const ticket = tx.saveTicket(rebuilt(lost, next, id, rank, tx.ts));
      tx.emit('renumbered', { ticket: next, data: renumberData(ticket, id, false, lost) });
      fixing.fixed.push({
        code: 'duplicate_id',
        ticket: id,
        message: `Rebuilt ${titleOf(lost)}, the other ${id}, as ${next} from the log. Its description was lost in the merge.`,
      });
    }
  }
}

function fixGit(fixing: Fixing): void {
  const files: string[] = [];
  // The order the check reports them in: the log's merge rule matters most.
  for (const path of [GITATTRIBUTES_PATH, GITIGNORE_PATH] as const) {
    const file = path === GITIGNORE_PATH ? fixing.found.gitignore : fixing.found.gitattributes;
    const missing = missingGitLines(path, file.text);
    if (missing.length === 0) continue;
    const before = file.text ?? '';
    const text = `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`;
    fixing.tx.writeFile(path, text, file.tag);
    file.text = text;
    files.push(path);
    fixing.fixed.push({
      code: 'git_setup',
      path,
      message: `Added ${missing.join(', ')} to ${path}.`,
    });
  }
  if (files.length > 0) fixing.tx.emit('repaired', { data: { fix: 'git', files } });
}

function fixStale(fixing: Fixing): void {
  const { tx } = fixing;
  for (const ticket of staleClaims({ tickets: tx.liveTickets(), config: tx.config, now: tx.now })) {
    const minutes = tx.config.stale_after_minutes;
    release(tx, ticket, `Released by clara doctor: nothing logged for over ${minutes} minutes.`);
    fixing.fixed.push({
      code: 'stale_claim',
      ticket: ticket.id,
      message: `Released ${ticket.id} from ${ticket.assignee}.`,
    });
  }
}

function fixEpics(fixing: Fixing): void {
  const { tx } = fixing;
  for (const { epic, target } of epicDrift({ tickets: tx.liveTickets(), config: tx.config })) {
    const next: Ticket = { ...epic, status: target };
    if (target === 'done') next.completed = tx.ts;
    else delete next.completed;
    if (target !== 'done' && next.started === undefined) next.started = tx.ts;
    tx.saveTicket(next);
    tx.emit('moved', {
      ticket: epic.id,
      actor: SYSTEM_ACTOR,
      data: { from: epic.status, to: target, via: 'epic' },
    });
    fixing.fixed.push({
      code: 'epic_status',
      ticket: epic.id,
      message: `Moved epic ${epic.id} from ${epic.status} to ${target}.`,
    });
  }
}

function fixRoutineTwins(fixing: Fixing): void {
  const { tx } = fixing;
  for (const { kept, extra } of routineTwins(tx.liveTickets())) {
    for (const ticket of extra.filter(untouched)) {
      tx.place(ticket.id, 'archive');
      tx.emit('archived', { ticket: ticket.id, data: { status: ticket.status } });
      fixing.fixed.push({
        code: 'routine_twice',
        ticket: ticket.id,
        message: `Archived ${ticket.id}, a second ticket for the routine ${kept.id} was made for.`,
      });
    }
  }
}

function fixRanks(fixing: Fixing): void {
  const { tx } = fixing;
  if (badRanks(tx.liveTickets()).length === 0) return;
  const ordered = [...tx.liveTickets().values()].sort(compareRank);
  const ranks = spacedRanks(ordered.length);
  const changed: string[] = [];
  ordered.forEach((ticket, index) => {
    const rank = ranks[index] as string;
    if (ticket.rank === rank) return;
    tx.saveTicket({ ...ticket, rank });
    changed.push(ticket.id);
  });
  tx.emit('repaired', { data: { fix: 'ranks', tickets: [...changed].sort() } });
  fixing.fixed.push({
    code: 'rank',
    message: `Spaced out the ranks of ${changed.length} ticket(s), keeping the order.`,
  });
}

/** A ticket's state the way replay sees it, as in "in_progress, agent:claude, 3 points". */
function describeState(ticket: Ticket): string {
  const parts: string[] = [ticket.status];
  if (ticket.assignee !== undefined) parts.push(ticket.assignee);
  if (ticket.sprint !== undefined) parts.push(ticket.sprint);
  if (ticket.points !== undefined)
    parts.push(`${ticket.points} point${ticket.points === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** Last: whatever still disagrees with the log is recorded as the files have it. */
function fixReplay(fixing: Fixing): void {
  const { tx } = fixing;
  const events = [...fixing.found.events, ...tx.events];
  const live = tx.liveTickets();
  const archived = tx.archivedTickets();
  // A file still to be settled cannot be compared with the log, nor an id two creations share.
  const unsettled = unsettledTickets(fixing.found);
  for (const duplicate of duplicateCreations(events)) unsettled.add(duplicate.ticket);
  const mismatched = new Map<string, boolean>();
  for (const mismatch of replayMismatches(live, archived, events)) {
    if (unsettled.has(mismatch.ticket)) continue;
    const removed = mismatch.field === 'missing_on_disk';
    mismatched.set(mismatch.ticket, removed);
  }
  const ids = [...new Set([...fixing.repairs.keys(), ...mismatched.keys()])].sort();
  // A ticket doctor already said it fixed gets its record without a second message.
  const reported = new Set(fixing.fixed.map((fixed) => fixed.ticket));
  for (const id of ids) {
    const ticket = live.get(id) ?? archived.get(id);
    // A settled conflict is a `conflict` repair; any other ticket here only needed the log to
    // agree with its file, a `replay` repair.
    const conflict = fixing.repairs.get(id);
    const data: Record<string, unknown> =
      conflict === undefined ? { fix: 'replay' } : { fix: 'conflict', ...conflict };
    if (ticket === undefined) data.removed = true;
    else Object.assign(data, stateData(ticket, archived.has(id)));
    tx.emit('repaired', { ticket: id, data });
    if (!mismatched.has(id) || reported.has(id)) continue;
    fixing.fixed.push({
      code: 'replay_mismatch',
      ticket: id,
      message:
        ticket === undefined
          ? `Recorded in the log that ${id}'s file is gone.`
          : `Recorded ${id} in the log as its file has it: ${describeState(ticket)}.`,
    });
  }
}

// -----------------------------------------------------------------------------------------
// The operations
// -----------------------------------------------------------------------------------------

export const doctorCheck = defineOperation({
  name: 'doctor.check',
  title: 'Check the board for problems',
  description:
    'Looks for what a merge or a hand edit can leave behind: conflict markers, a number two branches both used, files Clara cannot read, a log that disagrees with the files, stale claims, broken references, dependency loops and settings Clara does not know. Says how to fix each, and which ones `doctor.fix` can fix.',
  input: z.strictObject({}),
  output: z.object({
    findings: z.array(findingOut),
    errors: z.number(),
    warnings: z.number(),
    fixable: z.number(),
  }),
  callers: ['person', 'agent'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx) {
    const findings = diagnose(inputFor(tx, await survey(tx)));
    return {
      findings,
      errors: findings.filter((finding) => finding.severity === 'error').length,
      warnings: findings.filter((finding) => finding.severity === 'warning').length,
      fixable: findings.filter((finding) => finding.fix !== undefined).length,
    };
  },
});

export const doctorFix = defineOperation({
  name: 'doctor.fix',
  title: 'Fix what the check found',
  description:
    'Fixes what `doctor.check` marks as fixable, in one commit: resolves conflicts in the log and in tickets, renumbers a ticket two branches both made, releases stale claims, moves epics that fell behind, archives a second ticket for one routine occurrence, spaces out ranks, repairs the git files, and records in the log what the files say. Lists what it did and what is left for a person.',
  input: z.strictObject({}),
  output: z.object({ fixed: z.array(fixedOut), left: z.array(findingOut) }),
  callers: ['person', 'agent'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: false,
  async run(tx) {
    const fixing: Fixing = { tx, found: await survey(tx), fixed: [], repairs: new Map() };
    fixLogs(fixing);
    await fixTickets(fixing);
    await fixLostDuplicates(fixing);
    fixGit(fixing);
    fixStale(fixing);
    fixEpics(fixing);
    fixRoutineTwins(fixing);
    fixRanks(fixing);
    fixReplay(fixing);
    const after = { ...fixing.found, events: [...fixing.found.events, ...tx.events] };
    const left: Finding[] = diagnose(inputFor(tx, after));
    return { fixed: fixing.fixed, left };
  },
});
