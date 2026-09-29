/**
 * A transaction is what an operation works on. It starts from a board read at one version,
 * keeps every change in memory, and turns them into one storage commit at the end. Nothing
 * is written while an operation runs, so an operation that throws leaves no trace.
 *
 * The clock is read once, when the transaction starts: every event and timestamp an
 * operation writes carries the same moment.
 */
import type { Env } from '../env.js';
import { isoDate, isoSeconds } from '../env.js';
import { closest, fail } from '../errors.js';
import { serializeConfig, serializeView } from '../format/config.js';
import { logPathFor, serializeEvent } from '../format/events.js';
import {
  agentPath,
  archivePath,
  CONFIG_PATH,
  releasePath,
  sprintPath,
  ticketPath,
  viewPath,
} from '../format/paths.js';
import { serializeAgent, serializeRelease, serializeSprint } from '../format/records.js';
import { serializeTicket } from '../format/ticket.js';
import type { LoadedLog } from '../log/log.js';
import { highestAllocated, loadLog, makeEvent } from '../log/log.js';
import type { Board, TicketLookup } from '../model/board.js';
import {
  normalizeSprintId,
  normalizeTicketId,
  parseActor,
  sprintNumber,
  ticketId,
  ticketNumber,
} from '../model/ids.js';
import type {
  ActorKind,
  AgentProfile,
  Config,
  Event,
  EventKind,
  Release,
  Sprint,
  Ticket,
  View,
} from '../model/types.js';
import type { Change, LocalStore, Storage } from '../storage/types.js';
import type { BoardCache } from './load.js';

export interface TransactionContext {
  board: Board;
  storage: Storage;
  env: Env;
  /** Who is acting: `sherwin`, `agent:claude` or `system`. */
  actor: string;
  cache?: BoardCache;
  local?: LocalStore;
}

type Where = 'live' | 'archive';

interface Placed {
  where: Where;
  ticket: Ticket;
}

/** A file the transaction writes or removes, with the tag it expects the file to have now. */
export interface PlannedFile {
  path: string;
  /** The tag the file has on the board that was read, or `null` when it did not exist. */
  expected: string | null;
  /** The new text, or `null` when the file is removed. */
  after: string | null;
}

export interface Plan {
  changes: Change[];
  /** Every file written or removed, the log excepted. */
  files: PlannedFile[];
}

type Hook = () => Promise<void>;

export class Transaction {
  readonly board: Board;
  readonly storage: Storage;
  readonly env: Env;
  readonly actor: string;
  readonly actorKind: ActorKind;
  readonly local: LocalStore | undefined;
  /** The moment of the transaction, as a `Date`, an ISO timestamp and a `YYYY-MM-DD` date. */
  readonly now: Date;
  readonly ts: string;
  readonly today: string;
  /** Events emitted so far, in order. */
  readonly events: Event[] = [];
  /** Things the caller should know that did not stop the operation. */
  readonly warnings: string[] = [];

  private readonly cache: BoardCache | undefined;
  private readonly tickets = new Map<string, Placed>();
  private readonly sprintChanges = new Map<string, Sprint>();
  private readonly releaseChanges = new Map<string, Release>();
  private readonly agentChanges = new Map<string, AgentProfile>();
  private readonly viewChanges = new Map<string, View | null>();
  private configChange: Config | undefined;
  private readonly raw = new Map<string, PlannedFile>();
  private readonly hooks: Hook[] = [];
  private live: Map<string, Ticket> | undefined;
  private history: Promise<LoadedLog> | undefined;
  /** The newest event in the log this transaction read: its own events sort after it. */
  private newestRead: string | undefined;

  constructor(context: TransactionContext) {
    this.board = context.board;
    this.storage = context.storage;
    this.env = context.env;
    this.actor = context.actor;
    this.actorKind = parseActor(context.actor).kind;
    this.cache = context.cache;
    this.local = context.local;
    this.now = context.env.clock.now();
    this.ts = isoSeconds(this.now);
    this.today = isoDate(this.now);
  }

  get isPerson(): boolean {
    return this.actorKind === 'person';
  }

  get isAgent(): boolean {
    return this.actorKind === 'agent';
  }

  /** The config, with any change this transaction made. */
  get config(): Config {
    return this.configChange ?? this.board.config;
  }

  // ---------------------------------------------------------------------------------------
  // Tickets
  // ---------------------------------------------------------------------------------------

  /** `12`, `gen-12` or `GEN-12` to `GEN-12`. */
  ticketId(input: string): string {
    return normalizeTicketId(input, this.config.key);
  }

  private placed(id: string): Placed | undefined {
    const changed = this.tickets.get(id);
    if (changed) return changed;
    const live = this.board.tickets.get(id);
    if (live) return { where: 'live', ticket: live };
    const archived = this.board.archived.get(id);
    return archived ? { where: 'archive', ticket: archived } : undefined;
  }

  /** A ticket by id, live or archived, as this transaction sees it. */
  findTicket(id: string): Ticket | undefined {
    return this.placed(id)?.ticket;
  }

  isArchived(id: string): boolean {
    return this.placed(id)?.where === 'archive';
  }

  /**
   * A live ticket by any accepted form of its id. An archived ticket is refused with the
   * way to bring it back, and a missing one with the nearest id, when there is one.
   */
  ticket(input: string): Ticket {
    const id = this.ticketId(input);
    const placed = this.placed(id);
    if (placed?.where === 'live') return placed.ticket;
    if (placed) {
      throw fail(
        'NOT_FOUND',
        `${id} is archived.`,
        `Bring it back with \`clara restore ${id}\` first.`,
        { ticket: id, archived: true },
      );
    }
    const near = closest(id, this.liveTickets().keys());
    throw fail(
      'NOT_FOUND',
      `There is no ticket ${id}.`,
      near
        ? `Did you mean ${near}? \`clara list\` shows every ticket.`
        : '`clara list` shows every ticket.',
      { ticket: id },
    );
  }

  /** Every live ticket by id, with this transaction's changes. */
  liveTickets(): ReadonlyMap<string, Ticket> {
    if (this.live) return this.live;
    const live = new Map(this.board.tickets);
    for (const [id, placed] of this.tickets) {
      if (placed.where === 'live') live.set(id, placed.ticket);
      else live.delete(id);
    }
    this.live = live;
    return live;
  }

  /** Every archived ticket by id, with this transaction's changes. */
  archivedTickets(): ReadonlyMap<string, Ticket> {
    const archived = new Map(this.board.archived);
    for (const [id, placed] of this.tickets) {
      if (placed.where === 'archive') archived.set(id, placed.ticket);
      else archived.delete(id);
    }
    return archived;
  }

  readonly lookup: TicketLookup = (id) => this.findTicket(id);

  /** Records a new or changed ticket. A ticket keeps its place, live or archived. */
  saveTicket(ticket: Ticket): Ticket {
    const where = this.placed(ticket.id)?.where ?? 'live';
    this.tickets.set(ticket.id, { where, ticket });
    this.live = undefined;
    return ticket;
  }

  /** Moves a ticket between `tickets/` and `archive/`. */
  place(id: string, where: Where): void {
    const placed = this.placed(id);
    if (placed === undefined)
      throw fail(
        'NOT_FOUND',
        `There is no ticket ${id}.`,
        '`clara list --all` shows every ticket.',
      );
    this.tickets.set(id, { where, ticket: placed.ticket });
    this.live = undefined;
  }

  /** Every ticket this transaction changed, with where it ends up. */
  changedTickets(): ReadonlyMap<string, Placed> {
    return this.tickets;
  }

  // ---------------------------------------------------------------------------------------
  // Sprints, releases, agents, views, config
  // ---------------------------------------------------------------------------------------

  sprintId(input: string): string {
    return normalizeSprintId(input);
  }

  sprints(): ReadonlyMap<string, Sprint> {
    if (this.sprintChanges.size === 0) return this.board.sprints;
    return new Map([...this.board.sprints, ...this.sprintChanges]);
  }

  sprint(input: string): Sprint {
    const id = this.sprintId(input);
    const sprint = this.sprints().get(id);
    if (sprint) return sprint;
    throw fail(
      'NOT_FOUND',
      `There is no sprint ${id}.`,
      '`clara sprint list` shows every sprint.',
      {
        sprint: id,
      },
    );
  }

  saveSprint(sprint: Sprint): Sprint {
    this.sprintChanges.set(sprint.id, sprint);
    return sprint;
  }

  releases(): ReadonlyMap<string, Release> {
    if (this.releaseChanges.size === 0) return this.board.releases;
    return new Map([...this.board.releases, ...this.releaseChanges]);
  }

  saveRelease(release: Release): Release {
    this.releaseChanges.set(release.id, release);
    return release;
  }

  agents(): ReadonlyMap<string, AgentProfile> {
    if (this.agentChanges.size === 0) return this.board.agents;
    return new Map([...this.board.agents, ...this.agentChanges]);
  }

  saveAgent(agent: AgentProfile): AgentProfile {
    this.agentChanges.set(agent.name, agent);
    return agent;
  }

  views(): ReadonlyMap<string, View> {
    if (this.viewChanges.size === 0) return this.board.views;
    const views = new Map(this.board.views);
    for (const [name, view] of this.viewChanges) {
      if (view === null) views.delete(name);
      else views.set(name, view);
    }
    return views;
  }

  /** `null` removes the view. */
  saveView(name: string, view: View | null): void {
    this.viewChanges.set(name, view);
  }

  saveConfig(config: Config): Config {
    this.configChange = config;
    return config;
  }

  /**
   * Writes or removes a file as it is, outside the records above: the files `init` lays
   * down, and the old contents an undo puts back. `expected` is the tag the file must have
   * now, or `null` when it must not exist.
   */
  writeFile(path: string, content: string | null, expected: string | null): void {
    this.raw.set(path, { path, expected, after: content });
  }

  // ---------------------------------------------------------------------------------------
  // Events, warnings, history
  // ---------------------------------------------------------------------------------------

  /** Records one event at the transaction's moment. `actor` defaults to whoever is acting. */
  emit(
    kind: EventKind,
    options: { ticket?: string; data?: Record<string, unknown>; actor?: string } = {},
  ): Event {
    const event = makeEvent(this.env, options.actor ?? this.actor, kind, {
      ticket: options.ticket,
      data: options.data,
      ts: this.ts,
      // An operation that read the log acts on all of it, so its events come after all of it.
      after: this.newestRead,
    });
    this.events.push(event);
    return event;
  }

  warn(text: string): void {
    if (!this.warnings.includes(text)) this.warnings.push(text);
  }

  /** The stored log, read once per transaction (and cached across them). */
  log(): Promise<LoadedLog> {
    this.history ??= loadLog(this.storage, this.cache?.log).then((loaded) => {
      this.newestRead = loaded.events.at(-1)?.id;
      return loaded;
    });
    return this.history;
  }

  /** The stored log followed by this transaction's events. */
  async allEvents(): Promise<Event[]> {
    return [...(await this.log()).events, ...this.events];
  }

  /**
   * The next free ticket id. Numbers are never reused (D-011): the highest number on the
   * board, in the archive, or ever handed out by a `created` event, plus one.
   */
  async nextTicketId(): Promise<string> {
    const key = this.config.key;
    let highest = highestAllocated(await this.allEvents(), key).ticket;
    for (const id of [
      ...this.board.tickets.keys(),
      ...this.board.archived.keys(),
      ...this.tickets.keys(),
    ]) {
      highest = Math.max(highest, ticketNumber(id));
    }
    return ticketId(key, highest + 1);
  }

  /** The next free sprint id, by the same rule. */
  async nextSprintId(): Promise<string> {
    let highest = highestAllocated(await this.allEvents(), this.config.key).sprint;
    for (const id of this.sprints().keys()) highest = Math.max(highest, sprintNumber(id));
    return `S${highest + 1}`;
  }

  /** Runs after a successful commit, in order. For machine-local bookkeeping only. */
  afterCommit(hook: Hook): void {
    this.hooks.push(hook);
  }

  async runHooks(): Promise<void> {
    for (const hook of this.hooks) await hook();
  }

  // ---------------------------------------------------------------------------------------
  // Turning the transaction into a commit
  // ---------------------------------------------------------------------------------------

  /** True when the transaction changed anything at all. */
  get touched(): boolean {
    return (
      this.events.length > 0 ||
      this.tickets.size > 0 ||
      this.sprintChanges.size > 0 ||
      this.releaseChanges.size > 0 ||
      this.agentChanges.size > 0 ||
      this.viewChanges.size > 0 ||
      this.configChange !== undefined ||
      this.raw.size > 0
    );
  }

  /**
   * The files to write. A record is written only when its text changes, except a ticket
   * with an event, which is always written so that its `updated` moves (D-009). Every write
   * is conditional on the tag the board was read with.
   */
  plan(): Plan {
    const files: PlannedFile[] = [];
    const tag = (path: string): string | null => this.board.tags.get(path) ?? null;
    const record = (path: string, before: string | undefined, after: string | null) => {
      if (after === (before ?? null)) return;
      files.push({ path, expected: before === undefined ? null : tag(path), after });
    };

    const withEvents = new Set<string>();
    for (const event of this.events) if (event.ticket !== undefined) withEvents.add(event.ticket);
    const ids = new Set([...this.tickets.keys(), ...withEvents]);
    for (const id of [...ids].sort()) {
      const original = this.board.tickets.has(id)
        ? { where: 'live' as Where, ticket: this.board.tickets.get(id) as Ticket }
        : this.board.archived.has(id)
          ? { where: 'archive' as Where, ticket: this.board.archived.get(id) as Ticket }
          : undefined;
      const next = this.tickets.get(id) ?? original;
      if (next === undefined) continue;
      const path = next.where === 'live' ? ticketPath(id) : archivePath(id);
      if (original === undefined) {
        files.push({
          path,
          expected: null,
          after: serializeTicket({ ...next.ticket, updated: this.ts }),
        });
        continue;
      }
      const oldPath = original.where === 'live' ? ticketPath(id) : archivePath(id);
      const same =
        serializeTicket({ ...next.ticket, updated: original.ticket.updated }) ===
        serializeTicket(original.ticket);
      if (same && oldPath === path && !withEvents.has(id)) continue;
      const after = serializeTicket({ ...next.ticket, updated: this.ts });
      if (oldPath === path) {
        files.push({ path, expected: tag(path), after });
      } else {
        files.push({ path: oldPath, expected: tag(oldPath), after: null });
        files.push({ path, expected: null, after });
      }
    }

    for (const [id, sprint] of this.sprintChanges) {
      const before = this.board.sprints.get(id);
      record(sprintPath(id), before && serializeSprint(before), serializeSprint(sprint));
    }
    for (const [id, release] of this.releaseChanges) {
      const before = this.board.releases.get(id);
      record(releasePath(id), before && serializeRelease(before), serializeRelease(release));
    }
    for (const [name, agent] of this.agentChanges) {
      const before = this.board.agents.get(name);
      record(agentPath(name), before && serializeAgent(before), serializeAgent(agent));
    }
    for (const [name, view] of this.viewChanges) {
      const before = this.board.views.get(name);
      record(viewPath(name), before && serializeView(before), view && serializeView(view));
    }
    if (this.configChange !== undefined) {
      record(CONFIG_PATH, serializeConfig(this.board.config), serializeConfig(this.configChange));
    }
    for (const file of this.raw.values()) files.push(file);

    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const changes: Change[] = files.map((file) =>
      file.after === null
        ? file.expected === null
          ? { type: 'delete', path: file.path }
          : { type: 'delete', path: file.path, ifTag: file.expected }
        : { type: 'write', path: file.path, content: file.after, ifTag: file.expected },
    );
    if (this.events.length > 0) {
      changes.push({
        type: 'append',
        path: logPathFor(this.ts),
        content: `${this.events.map(serializeEvent).join('\n')}\n`,
      });
    }
    return { changes, files };
  }
}
