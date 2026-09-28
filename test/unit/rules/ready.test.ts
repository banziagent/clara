import { describe, expect, it } from 'vitest';
import { compareReady, isReady, readyTickets } from '../../../library/rules/ready.js';
import { lookupOf, makeTicket } from '../../helpers/factory.js';

describe('rule 7: ready work', () => {
  const dependency = makeTicket({ id: 'GEN-9', status: 'in_progress' });
  const lookup = lookupOf([dependency]);

  it('is in todo, with every dependency done, and free or assigned to the asker', () => {
    expect(isReady(makeTicket(), lookup)).toBe(true);
    expect(isReady(makeTicket(), lookup, 'agent:claude')).toBe(true);
    expect(isReady(makeTicket({ assignee: 'agent:claude' }), lookup, 'agent:claude')).toBe(true);
  });

  it('is not a ticket in any other status', () => {
    for (const status of ['backlog', 'in_progress', 'blocked', 'in_review', 'done'] as const) {
      expect(isReady(makeTicket({ status }), lookup)).toBe(false);
    }
  });

  it('is not a ticket assigned to someone else', () => {
    expect(isReady(makeTicket({ assignee: 'sherwin' }), lookup, 'agent:claude')).toBe(false);
    expect(isReady(makeTicket({ assignee: 'sherwin' }), lookup)).toBe(false);
  });

  it('is not a ticket that waits for another', () => {
    expect(isReady(makeTicket({ depends_on: ['GEN-9'] }), lookup)).toBe(false);
    const done = lookupOf([{ ...dependency, status: 'done' }]);
    expect(isReady(makeTicket({ depends_on: ['GEN-9'] }), done)).toBe(true);
  });

  it('is never an epic', () => {
    expect(isReady(makeTicket({ type: 'epic' }), lookup)).toBe(false);
  });

  it('comes in the order: active sprint, then priority, then rank', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', priority: 'p0', rank: 'i009' }),
      makeTicket({ id: 'GEN-2', priority: 'p3', rank: 'i001', sprint: 'S2' }),
      makeTicket({ id: 'GEN-3', priority: 'p1', rank: 'i009', sprint: 'S2' }),
      makeTicket({ id: 'GEN-4', priority: 'p1', rank: 'i001', sprint: 'S2' }),
      makeTicket({ id: 'GEN-5', priority: 'p0', rank: 'i001' }),
      makeTicket({ id: 'GEN-6', priority: 'p0', rank: 'i001', sprint: 'S1' }),
      makeTicket({ id: 'GEN-7', status: 'backlog', priority: 'p0', sprint: 'S2' }),
    ];
    const order = (activeSprint?: string) =>
      readyTickets(tickets, lookupOf(tickets), activeSprint ? { activeSprint } : {}).map(
        (ticket) => ticket.id,
      );
    expect(order('S2')).toEqual(['GEN-4', 'GEN-3', 'GEN-2', 'GEN-5', 'GEN-6', 'GEN-1']);
    // With no sprint running, only priority and rank count.
    expect(order()).toEqual(['GEN-5', 'GEN-6', 'GEN-1', 'GEN-4', 'GEN-3', 'GEN-2']);
  });

  it('offers a ticket assigned to the asker and hides one assigned to another', () => {
    const tickets = [
      makeTicket({ id: 'GEN-1', assignee: 'agent:codex' }),
      makeTicket({ id: 'GEN-2', assignee: 'agent:claude' }),
      makeTicket({ id: 'GEN-3' }),
    ];
    const ids = readyTickets(tickets, lookupOf(tickets), { asker: 'agent:claude' }).map(
      (ticket) => ticket.id,
    );
    expect(ids).toEqual(['GEN-2', 'GEN-3']);
  });

  it('breaks a tie in everything by ticket number', () => {
    const a = makeTicket({ id: 'GEN-12' });
    const b = makeTicket({ id: 'GEN-3' });
    expect(compareReady(a, b)).toBeGreaterThan(0);
    expect(compareReady(a, a, 'S1')).toBe(0);
  });
});
