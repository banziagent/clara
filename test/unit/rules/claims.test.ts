import { describe, expect, it } from 'vitest';
import type { ClaraError } from '../../../library/errors.js';
import type { Ticket } from '../../../library/model/types.js';
import {
  checkClaim,
  HELD_STATUSES,
  holderOf,
  isStale,
  wipCount,
  wipLimitHit,
  wipWarning,
} from '../../../library/rules/claims.js';
import { byId, lookupOf, makeConfig, makeTicket } from '../../helpers/factory.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    return error as ClaraError;
  }
  throw new Error('Expected a refusal.');
}

function claim(ticket: Ticket, actor: string, others: Ticket[] = [], config = makeConfig()) {
  const all = [ticket, ...others];
  return checkClaim(config, byId(all), lookupOf(all), ticket, actor);
}

describe('holding a ticket', () => {
  it('is the assignee while the work is under way', () => {
    expect(HELD_STATUSES).toEqual(['in_progress', 'blocked', 'in_review']);
    for (const status of HELD_STATUSES) {
      expect(holderOf(makeTicket({ status, assignee: 'agent:claude' }))).toBe('agent:claude');
      expect(holderOf(makeTicket({ status }))).toBeUndefined();
    }
    for (const status of ['backlog', 'todo', 'done'] as const) {
      expect(holderOf(makeTicket({ status, assignee: 'sherwin' }))).toBeUndefined();
    }
  });
});

describe('rule 3: claiming', () => {
  it('lets an agent claim a free ticket in todo', () => {
    expect(claim(makeTicket(), 'agent:claude')).toEqual({ warnings: [] });
  });

  it('lets someone claim a ticket in todo that is already assigned to them', () => {
    expect(claim(makeTicket({ assignee: 'agent:claude' }), 'agent:claude').warnings).toEqual([]);
  });

  it('lets a person claim straight from the backlog, and refuses an agent', () => {
    const ticket = makeTicket({ status: 'backlog' });
    expect(claim(ticket, 'sherwin').warnings).toEqual([]);
    const error = caught(() => claim(ticket, 'agent:claude'));
    expect(error.code).toBe('CLAIM_BACKLOG');
    expect(error.message).toBe('GEN-1 is still in the backlog.');
    expect(error.exitCode).toBe(3);
    // An agent may move backlog to todo (SPEC D2), so the hint names that move rather than
    // sending the agent to ask a person for it.
    expect(error.hint).toContain('clara move GEN-1 todo');
    expect(error.hint).not.toMatch(/a person/i);
  });

  it('refuses a ticket someone else holds', () => {
    for (const status of HELD_STATUSES) {
      const error = caught(() =>
        claim(makeTicket({ status, assignee: 'agent:codex' }), 'agent:claude'),
      );
      expect(error.code).toBe('CLAIM_HELD');
      expect(error.message).toBe('GEN-1 is held by agent:codex.');
      expect(error.details).toEqual({ ticket: 'GEN-1', holder: 'agent:codex' });
    }
  });

  it('refuses a second claim by the same actor, so two sessions never both hold it', () => {
    const error = caught(() =>
      claim(makeTicket({ status: 'in_progress', assignee: 'agent:claude' }), 'agent:claude'),
    );
    expect(error.code).toBe('CLAIM_HELD');
    expect(error.message).toBe('You already hold GEN-1.');
    expect(error.hint).toContain('clara release GEN-1');
  });

  it('refuses a ticket in todo that is assigned to someone else, for people too', () => {
    for (const actor of ['agent:claude', 'bharat']) {
      const error = caught(() => claim(makeTicket({ assignee: 'sherwin' }), actor));
      expect(error.code).toBe('CLAIM_HELD');
      expect(error.message).toBe('GEN-1 is assigned to sherwin.');
    }
  });

  it('refuses an epic', () => {
    const error = caught(() => claim(makeTicket({ type: 'epic' }), 'sherwin'));
    expect(error.code).toBe('CLAIM_EPIC');
  });

  it('refuses a ticket that is not waiting to be started', () => {
    const done = caught(() => claim(makeTicket({ status: 'done' }), 'sherwin'));
    expect(done.code).toBe('CLAIM_STATUS');
    expect(done.hint).toContain('reopen');
    // In progress with nobody on it: a person moved it there by hand.
    const adrift = caught(() => claim(makeTicket({ status: 'in_review' }), 'agent:claude'));
    expect(adrift.code).toBe('CLAIM_STATUS');
    expect(adrift.hint).toBe('Only a ticket in todo can be claimed.');
    expect(adrift.details).toEqual({ ticket: 'GEN-1', status: 'in_review' });
  });

  it('refuses while a dependency is not done, for people too', () => {
    const ticket = makeTicket({ depends_on: ['GEN-2', 'GEN-3'] });
    const others = [
      makeTicket({ id: 'GEN-2', status: 'done' }),
      makeTicket({ id: 'GEN-3', status: 'in_progress' }),
    ];
    for (const actor of ['agent:claude', 'sherwin']) {
      const error = caught(() => claim(ticket, actor, others));
      expect(error.code).toBe('CLAIM_DEPENDENCY');
      expect(error.message).toBe('GEN-1 waits for GEN-3.');
      expect(error.details).toEqual({ ticket: 'GEN-1', waiting_for: ['GEN-3'] });
    }
    const finished = others.map((other) => ({ ...other, status: 'done' as const }));
    expect(claim(ticket, 'agent:claude', finished).warnings).toEqual([]);
  });

  it('refuses an agent at the WIP limit and warns a person', () => {
    const config = makeConfig({ wip_limits: { in_progress: 2 } });
    const busy = [
      makeTicket({ id: 'GEN-2', status: 'in_progress', assignee: 'agent:codex' }),
      makeTicket({ id: 'GEN-3', status: 'in_progress', assignee: 'bharat' }),
    ];
    const error = caught(() => claim(makeTicket(), 'agent:claude', busy, config));
    expect(error.code).toBe('CLAIM_WIP_LIMIT');
    expect(error.message).toBe('in_progress is full: 2 of 2 tickets.');
    expect(error.details).toEqual({ ticket: 'GEN-1', limit: 2, count: 2 });

    expect(claim(makeTicket(), 'sherwin', busy, config).warnings).toEqual([
      'in_progress holds 2 of 2 tickets allowed by its WIP limit.',
    ]);
    expect(claim(makeTicket(), 'agent:claude', busy.slice(1), config).warnings).toEqual([]);
  });
});

describe('rule 12: WIP limits', () => {
  const tickets = [
    makeTicket({ id: 'GEN-1', status: 'in_review' }),
    makeTicket({ id: 'GEN-2', status: 'in_review' }),
    makeTicket({ id: 'GEN-3', status: 'in_review', type: 'epic' }),
    makeTicket({ id: 'GEN-4', status: 'todo' }),
  ];

  it('counts the work in a column and leaves epics out', () => {
    expect(wipCount(tickets, 'in_review')).toBe(2);
    expect(wipCount(tickets, 'blocked')).toBe(0);
  });

  it('is hit by a ticket entering a full column', () => {
    const config = makeConfig({ wip_limits: { in_review: 2 } });
    const hit = wipLimitHit(config, tickets, tickets[3] as Ticket, 'in_review');
    expect(hit).toEqual({ status: 'in_review', limit: 2, count: 2 });
    expect(wipWarning(hit as never)).toBe(
      'in_review holds 2 of 2 tickets allowed by its WIP limit.',
    );
  });

  it('is not hit by a ticket already in the column, by an epic, or where there is no limit', () => {
    const config = makeConfig({ wip_limits: { in_review: 2 } });
    expect(wipLimitHit(config, tickets, tickets[0] as Ticket, 'in_review')).toBeUndefined();
    expect(
      wipLimitHit(config, tickets, makeTicket({ id: 'GEN-9', type: 'epic' }), 'in_review'),
    ).toBeUndefined();
    expect(wipLimitHit(config, tickets, tickets[3] as Ticket, 'in_progress')).toBeUndefined();
    const roomy = makeConfig({ wip_limits: { in_review: 3 } });
    expect(wipLimitHit(roomy, tickets, tickets[3] as Ticket, 'in_review')).toBeUndefined();
  });
});

describe('rule 9: stale claims', () => {
  const config = makeConfig({ stale_after_minutes: 120 });
  const held = makeTicket({
    status: 'in_progress',
    assignee: 'agent:claude',
    updated: '2026-11-16T09:00:00Z',
  });

  it('is an agent holding a ticket in progress with no event for too long', () => {
    expect(isStale(held, config, new Date('2026-11-16T11:00:00Z'))).toBe(false);
    expect(isStale(held, config, new Date('2026-11-16T11:00:01Z'))).toBe(true);
  });

  it('never applies to a person, a free ticket, or work that waits for a person', () => {
    const late = new Date('2026-11-17T09:00:00Z');
    expect(isStale({ ...held, assignee: 'sherwin' }, config, late)).toBe(false);
    const { assignee: _assignee, ...free } = held;
    expect(isStale(free, config, late)).toBe(false);
    expect(isStale({ ...held, status: 'blocked' }, config, late)).toBe(false);
    expect(isStale({ ...held, status: 'in_review' }, config, late)).toBe(false);
    expect(isStale({ ...held, status: 'todo' }, config, late)).toBe(false);
  });
});
