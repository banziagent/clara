/**
 * Changes Clara makes on its own after an operation, as `system`, in the same commit
 * (D-014): checks that pass approve work under `review.mode: gates`, and an epic follows its
 * tickets to done and back (rule 10, D-015). Each change is an event like any other.
 */
import { effectiveEvents } from '../log/log.js';
import { formatActor, SYSTEM } from '../model/ids.js';
import type { Event, Ticket } from '../model/types.js';
import { epicChildren, epicTarget } from '../rules/epics.js';
import { judgeRun } from '../rules/review.js';
import type { Transaction } from './tx.js';

const SYSTEM_ACTOR = formatActor(SYSTEM);

function newest(events: readonly Event[], ticket: string, kind: string): Event | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i] as Event;
    if (event.ticket === ticket && event.kind === kind) return event;
  }
  return undefined;
}

/**
 * Whether the checks approve this ticket now: the board is in gates mode and has checks,
 * the ticket is in review, and the newest check run passed every check the board has, on the
 * commit it was completed at (`judgeRun`).
 */
export function gatesApprove(tx: Transaction, ticket: Ticket, events: readonly Event[]): boolean {
  const config = tx.config;
  if (config.review.mode !== 'gates' || config.checks.length === 0) return false;
  if (ticket.status !== 'in_review') return false;
  const completed = newest(events, ticket.id, 'completed');
  const verified = newest(events, ticket.id, 'verified');
  if (completed === undefined || verified === undefined) return false;
  const commit = completed.data?.commit;
  return (
    typeof commit === 'string' &&
    commit !== '' &&
    verified.data?.commit === commit &&
    judgeRun(verified.data, config.checks).passed
  );
}

async function approveByGates(tx: Transaction): Promise<void> {
  const config = tx.config;
  if (config.review.mode !== 'gates' || config.checks.length === 0) return;
  const candidates = new Set<string>();
  for (const event of tx.events) {
    if (event.ticket !== undefined && (event.kind === 'completed' || event.kind === 'verified')) {
      candidates.add(event.ticket);
    }
  }
  if (candidates.size === 0) return;
  const events = effectiveEvents(await tx.allEvents());
  for (const id of [...candidates].sort()) {
    const ticket = tx.liveTickets().get(id);
    if (ticket === undefined || !gatesApprove(tx, ticket, events)) continue;
    tx.saveTicket({ ...ticket, status: 'done', completed: tx.ts });
    tx.emit('approved', {
      ticket: id,
      actor: SYSTEM_ACTOR,
      data: { from: 'in_review', to: 'done', via: 'gates' },
    });
  }
}

function followEpics(tx: Transaction): void {
  if (!tx.config.automations.epic_auto_done) return;
  const epics = new Set<string>();
  // Undo writes files back as they were, so look at those as well as recorded changes.
  for (const [id, placed] of tx.touchedTickets()) {
    const before = tx.board.tickets.get(id) ?? tx.board.archived.get(id);
    if (placed?.ticket.epic !== undefined) epics.add(placed.ticket.epic);
    if (before?.epic !== undefined) epics.add(before.epic);
  }
  const live = tx.liveTickets();
  for (const id of [...epics].sort()) {
    const epic = live.get(id);
    if (epic === undefined || epic.type !== 'epic') continue;
    const target = epicTarget(epic, epicChildren(id, live.values()));
    if (target === undefined) continue;
    const next: Ticket = { ...epic, status: target };
    if (target === 'done') next.completed = tx.ts;
    else delete next.completed;
    if (target !== 'done' && next.started === undefined) next.started = tx.ts;
    tx.saveTicket(next);
    tx.emit('moved', {
      ticket: id,
      actor: SYSTEM_ACTOR,
      data: { from: epic.status, to: target, reason: 'epic' },
    });
  }
}

/** Runs every derived change. The engine calls it once, after the operation itself. */
export async function derive(tx: Transaction): Promise<void> {
  await approveByGates(tx);
  followEpics(tx);
}
