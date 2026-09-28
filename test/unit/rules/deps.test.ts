import { describe, expect, it } from 'vitest';
import {
  dependents,
  findDependencyCycle,
  findParentCycle,
  unmetDependencies,
} from '../../../library/rules/deps.js';
import { lookupOf, makeTicket } from '../../helpers/factory.js';

describe('rule 7: dependencies', () => {
  it('lists the dependencies that are not done', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', depends_on: ['GEN-2', 'GEN-3', 'GEN-4', 'GEN-9'] }),
      makeTicket({ id: 'GEN-2', status: 'done' }),
      makeTicket({ id: 'GEN-3', status: 'in_review' }),
    ];
    const archived = [makeTicket({ id: 'GEN-4', status: 'done' })];
    expect(unmetDependencies(tickets[0] as never, lookupOf(tickets, archived))).toEqual([
      'GEN-3',
      // A dependency with no file is not done.
      'GEN-9',
    ]);
  });

  it('finds the tickets that wait for one', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1' }),
      makeTicket({ id: 'GEN-2', depends_on: ['GEN-1'] }),
      makeTicket({ id: 'GEN-3', depends_on: ['GEN-2'] }),
      makeTicket({ id: 'GEN-4', depends_on: ['GEN-3', 'GEN-1'] }),
    ];
    expect(dependents('GEN-1', tickets).map((ticket) => ticket.id)).toEqual(['GEN-2', 'GEN-4']);
    expect(dependents('GEN-4', tickets)).toEqual([]);
  });
});

describe('rule 8: no loops', () => {
  const tickets = [
    makeTicket({ id: 'GEN-1' }),
    makeTicket({ id: 'GEN-2', depends_on: ['GEN-1'] }),
    makeTicket({ id: 'GEN-3', depends_on: ['GEN-2'] }),
    makeTicket({ id: 'GEN-4', depends_on: ['GEN-2', 'GEN-3'] }),
  ];
  const lookup = lookupOf(tickets);

  it('finds the loop a new dependency would close', () => {
    expect(findDependencyCycle('GEN-1', ['GEN-3'], lookup)).toEqual([
      'GEN-1',
      'GEN-3',
      'GEN-2',
      'GEN-1',
    ]);
  });

  it('refuses a ticket that depends on itself', () => {
    expect(findDependencyCycle('GEN-1', ['GEN-1'], lookup)).toEqual(['GEN-1', 'GEN-1']);
  });

  it('accepts a dependency that closes no loop', () => {
    expect(findDependencyCycle('GEN-4', ['GEN-1'], lookup)).toBeUndefined();
    expect(findDependencyCycle('GEN-9', ['GEN-4', 'GEN-8'], lookup)).toBeUndefined();
    expect(findDependencyCycle('GEN-1', [], lookup)).toBeUndefined();
  });

  it('copes with a diamond, visiting each ticket once', () => {
    // GEN-4 reaches GEN-2 two ways; neither leads back to GEN-5.
    expect(findDependencyCycle('GEN-5', ['GEN-4'], lookup)).toBeUndefined();
  });

  it('terminates on a loop that is already in the files and does not involve the ticket', () => {
    const broken = lookupOf([
      makeTicket({ id: 'GEN-1', depends_on: ['GEN-2'] }),
      makeTicket({ id: 'GEN-2', depends_on: ['GEN-1'] }),
    ]);
    expect(findDependencyCycle('GEN-3', ['GEN-1'], broken)).toBeUndefined();
  });

  it('follows a chain thousands of tickets long without overflowing the stack', () => {
    const chain = Array.from({ length: 5000 }, (_, i) =>
      makeTicket({ id: `GEN-${i + 2}`, depends_on: [`GEN-${i + 1}`] }),
    );
    const cycle = findDependencyCycle('GEN-1', ['GEN-5001'], lookupOf(chain));
    expect(cycle).toHaveLength(5002);
    expect(cycle?.[0]).toBe('GEN-1');
    expect(cycle?.at(-1)).toBe('GEN-1');
  });

  it('finds a loop in the parent chain', () => {
    const family = lookupOf([
      makeTicket({ id: 'GEN-1' }),
      makeTicket({ id: 'GEN-2', parent: 'GEN-1' }),
      makeTicket({ id: 'GEN-3', parent: 'GEN-2' }),
    ]);
    expect(findParentCycle('GEN-1', 'GEN-3', family)).toEqual(['GEN-1', 'GEN-3', 'GEN-2', 'GEN-1']);
    expect(findParentCycle('GEN-1', 'GEN-1', family)).toEqual(['GEN-1', 'GEN-1']);
    expect(findParentCycle('GEN-3', 'GEN-1', family)).toBeUndefined();
    expect(findParentCycle('GEN-4', 'GEN-9', family)).toBeUndefined();
  });
});
