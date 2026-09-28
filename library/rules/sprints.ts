/**
 * Rule 11. A sprint is planned, then active, then closed, and one is active at a time.
 * Starting records what the team committed to. Closing records what was done, writes a
 * short report and returns what was not finished.
 */
import { fail } from '../errors.js';
import { activeSprintOf } from '../model/board.js';
import { ticketNumber } from '../model/ids.js';
import type { Sprint, SprintCommitment, SprintResult, Ticket } from '../model/types.js';

export const REPORT_TITLE = 'Report';

const byNumber = (a: Ticket, b: Ticket) => ticketNumber(a.id) - ticketNumber(b.id);

/** The work in a sprint, lowest number first. Epics are left out: their tickets carry the work. */
export function sprintTickets(sprintId: string, tickets: Iterable<Ticket>): Ticket[] {
  const members: Ticket[] = [];
  for (const ticket of tickets) {
    if (ticket.sprint === sprintId && ticket.type !== 'epic') members.push(ticket);
  }
  return members.sort(byNumber);
}

function sumPoints(tickets: readonly Ticket[]): number {
  let total = 0;
  for (const ticket of tickets) total += ticket.points ?? 0;
  return total;
}

/** Throws unless the sprint can start: it is planned, and no other sprint is running. */
export function checkSprintStart(sprint: Sprint, sprints: Iterable<Sprint>): void {
  if (sprint.status !== 'planned') {
    throw fail(
      'SPRINT_STATUS',
      `${sprint.id} is ${sprint.status}; only a planned sprint can start.`,
      sprint.status === 'active'
        ? 'It is already running.'
        : 'A closed sprint stays closed. Create a new one with `clara sprint create`.',
      { sprint: sprint.id, status: sprint.status },
    );
  }
  const running = activeSprintOf(sprints);
  if (running) {
    throw fail(
      'SPRINT_ACTIVE_EXISTS',
      `${running.id} "${running.name}" is still active.`,
      `Close it first with \`clara sprint close ${running.id}\`. One sprint runs at a time.`,
      { sprint: sprint.id, active: running.id },
    );
  }
}

/** Throws unless the sprint can close: it has to be the active one. */
export function checkSprintClose(sprint: Sprint): void {
  if (sprint.status === 'active') return;
  throw fail(
    'SPRINT_STATUS',
    `${sprint.id} is ${sprint.status}; only the active sprint can close.`,
    sprint.status === 'planned'
      ? `Start it first with \`clara sprint start ${sprint.id}\`.`
      : 'It is already closed.',
    { sprint: sprint.id, status: sprint.status },
  );
}

/** What the team takes on when the sprint starts: everything in it that is not done yet. */
export function sprintCommitment(members: readonly Ticket[]): SprintCommitment {
  const open = members.filter((ticket) => ticket.status !== 'done');
  return { tickets: open.map((ticket) => ticket.id), points: sumPoints(open) };
}

/** What a closing sprint finished, and what goes back. */
export function sprintResult(members: readonly Ticket[]): SprintResult {
  const done = members.filter((ticket) => ticket.status === 'done');
  const returned = members.filter((ticket) => ticket.status !== 'done');
  return {
    done: done.map((ticket) => ticket.id),
    points: sumPoints(done),
    returned: returned.map((ticket) => ticket.id),
  };
}

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`;
}

function line(ticket: Ticket): string {
  const points = ticket.points === undefined ? '' : ` (${ticket.points})`;
  return `- ${ticket.id} ${ticket.title}${points}`;
}

/**
 * The report written into the sprint file when it closes. Short on purpose: the numbers a
 * retrospective starts from, and the two lists.
 */
export function sprintReport(
  sprint: Sprint,
  members: readonly Ticket[],
  closedOn: string,
  into?: string,
): string {
  const result = sprintResult(members);
  const done = members.filter((ticket) => ticket.status === 'done');
  const returned = members.filter((ticket) => ticket.status !== 'done');
  const total = members.length;
  const points = sumPoints(members);
  const lines = [
    `Closed on ${closedOn}. ${done.length} of ${plural(total, 'ticket')} done, ${result.points} of ${plural(points, 'point')}.`,
  ];
  if (sprint.commitment) {
    const kept = sprint.commitment.tickets.filter((id) => result.done.includes(id)).length;
    const added = members.filter((ticket) => !sprint.commitment?.tickets.includes(ticket.id));
    lines.push(
      '',
      `Committed to ${plural(sprint.commitment.tickets.length, 'ticket')} and ${plural(sprint.commitment.points, 'point')} at the start; ${kept} of those were finished. ${plural(added.length, 'ticket')} joined after the start.`,
    );
  }
  if (done.length > 0) lines.push('', '**Done**', '', ...done.map(line));
  if (returned.length > 0) {
    const where = into === undefined ? 'Returned to the backlog' : `Carried over to ${into}`;
    lines.push('', `**${where}**`, '', ...returned.map(line));
  }
  return lines.join('\n');
}
