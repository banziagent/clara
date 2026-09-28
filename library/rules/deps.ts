/**
 * Rules 7 and 8: what a ticket waits for, and the checks that keep dependencies and the
 * parent chain free of loops.
 */
import type { TicketLookup } from '../model/board.js';
import type { Ticket } from '../model/types.js';

/**
 * The dependencies that are not done yet. A dependency whose file is missing counts as not
 * done: `clara doctor` reports the dangling reference.
 */
export function unmetDependencies(ticket: Ticket, lookup: TicketLookup): string[] {
  return ticket.depends_on.filter((id) => lookup(id)?.status !== 'done');
}

/** The tickets that wait for this one. */
export function dependents(id: string, tickets: Iterable<Ticket>): Ticket[] {
  const waiting: Ticket[] = [];
  for (const ticket of tickets) if (ticket.depends_on.includes(id)) waiting.push(ticket);
  return waiting;
}

function pathTo(
  target: string,
  start: string,
  next: (id: string) => readonly string[],
): string[] | undefined {
  // Iterative depth-first search: a board can hold a chain thousands of tickets long.
  const seen = new Set<string>();
  const stack: Array<{ id: string; path: string[] }> = [{ id: start, path: [start] }];
  while (stack.length > 0) {
    const { id, path } = stack.pop() as { id: string; path: string[] };
    if (id === target) return path;
    if (seen.has(id)) continue;
    seen.add(id);
    const following = next(id);
    for (let i = following.length - 1; i >= 0; i--) {
      const step = following[i] as string;
      if (!seen.has(step)) stack.push({ id: step, path: [...path, step] });
    }
  }
  return undefined;
}

/**
 * The loop that would exist if `id` depended on `dependsOn`, as the ids along it starting and
 * ending with `id`: `[GEN-1, GEN-2, GEN-3, GEN-1]`. Returns nothing when there is no loop.
 */
export function findDependencyCycle(
  id: string,
  dependsOn: readonly string[],
  lookup: TicketLookup,
): string[] | undefined {
  for (const dependency of dependsOn) {
    const path = pathTo(id, dependency, (at) => lookup(at)?.depends_on ?? []);
    if (path) return [id, ...path];
  }
  return undefined;
}

/**
 * The loop that would exist if `parent` became the parent of `id`, in the same form as
 * `findDependencyCycle`.
 */
export function findParentCycle(
  id: string,
  parent: string,
  lookup: TicketLookup,
): string[] | undefined {
  const path = pathTo(id, parent, (at) => {
    const above = lookup(at)?.parent;
    return above === undefined ? [] : [above];
  });
  return path ? [id, ...path] : undefined;
}
