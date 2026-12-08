/**
 * Where a ticket's work starts from and lands (D-179). By default every ticket branches from
 * the board's base branch and lands on it. Under `conductor.land_per: epic`, a ticket in an
 * epic branches from the epic's own branch and lands on it, and the epic lands on the base
 * branch as one, once its tickets are done.
 */
import type { BranchChanges, RepoReader } from './changes.js';
import type { ConductorConfig, Ticket } from './types.js';

/** The branch an epic's tickets gather on: `clara/epic/APP-1`. */
export function epicBranch(epic: string): string {
  return `clara/epic/${epic}`;
}

/** Whether `branch` is the branch Clara keeps for an epic. */
export function isEpicBranch(branch: string): boolean {
  return branch.startsWith('clara/epic/');
}

/**
 * The epic whose branch the ticket's work lands on, or undefined when it lands on the base
 * branch: the board lands per ticket, or the ticket is in no epic.
 */
export function landingEpic(
  conductor: Pick<ConductorConfig, 'land_per'>,
  ticket: Pick<Ticket, 'epic'>,
): string | undefined {
  return conductor.land_per === 'epic' ? ticket.epic : undefined;
}

/** The branch the ticket's work starts from and lands on. */
export function landingBranch(
  conductor: Pick<ConductorConfig, 'land_per' | 'base_branch'>,
  ticket: Pick<Ticket, 'epic'>,
): string {
  const epic = landingEpic(conductor, ticket);
  return epic === undefined ? conductor.base_branch : epicBranch(epic);
}

/**
 * What the ticket's branch changes since it left the branch it lands on. Its epic's branch
 * may not be in this checkout, as when the branch was made on another machine; the base
 * branch is read then. Undefined when git cannot tell.
 */
export async function landingChanges(
  repo: Pick<RepoReader, 'changes'>,
  conductor: Pick<ConductorConfig, 'land_per' | 'base_branch'>,
  ticket: Pick<Ticket, 'epic'>,
  branch: string,
  limit: number,
): Promise<BranchChanges | undefined> {
  const base = landingBranch(conductor, ticket);
  const changes = await repo.changes(base, branch, limit);
  if (changes !== undefined || base === conductor.base_branch) return changes;
  return repo.changes(conductor.base_branch, branch, limit);
}
