/**
 * Browser notifications (SPEC D14): which events notify the person looking at the page, that
 * only new ones do and only while the tab is hidden, and that the choice is kept in this
 * browser under the name the first load reads.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computed, signal } from '@preact/signals';
import { afterEach, describe, expect, it } from 'vitest';
import type { Event } from '../../../library/model/types.js';
import {
  ALERTS_STORE,
  type Alert,
  type AlertsHost,
  alertFor,
  alertsOn,
  follow,
  keepAlerts,
  unfollow,
} from '../../../web/lib/alerts.js';
import type { Clara } from '../../../web/state/context.js';

const NOW = Date.parse('2026-11-24T09:00:00Z');
let next = 0;
function event(kind: string, data: Record<string, unknown>, extra: Partial<Event> = {}): Event {
  next += 1;
  return {
    v: 1,
    id: `01J${String(next).padStart(23, '0')}`,
    ts: new Date(NOW).toISOString(),
    actor: 'agent:claude',
    kind,
    ticket: 'APP-3',
    data,
    ...extra,
  };
}

describe('alertFor', () => {
  const card = { title: 'Refunds' };

  it('notifies a person of a question asked of them, with the question', () => {
    expect(
      alertFor(event('blocked', { question: 'Which bank?\nMore' }), 'grace', 'human', card),
    ).toEqual({
      title: 'APP-3 needs your answer',
      body: 'Which bank?',
      ticket: 'APP-3',
    });
    expect(alertFor(event('blocked', { reason: 'No keys' }), 'grace', 'gates', card)?.body).toBe(
      'No keys',
    );
    expect(alertFor(event('blocked', {}), 'grace', 'gates', card)?.body).toBe('Refunds');
  });

  it('notifies of work in review only when people review it', () => {
    const handed = event('completed', { from: 'in_progress', to: 'in_review', summary: 'Done' });
    expect(alertFor(handed, 'grace', 'human', card)).toEqual({
      title: 'APP-3 is waiting for your review',
      body: 'Refunds',
      ticket: 'APP-3',
    });
    expect(alertFor(handed, 'grace', 'agent', card)).toBeUndefined();
    expect(alertFor(handed, 'grace', 'gates', card)).toBeUndefined();
    const moved = event('moved', { from: 'todo', to: 'in_review' }, { actor: 'bharat' });
    expect(alertFor(moved, 'grace', 'human', card)?.title).toBe('APP-3 is waiting for your review');
  });

  it('notifies of a comment that mentions the person, and not of one that mentions another', () => {
    const named = event('commented', { text: '@grace can you look?', mentions: ['grace'] });
    expect(alertFor(named, 'grace', 'human', card)).toEqual({
      title: 'claude mentioned you on APP-3',
      body: '@grace can you look?',
      ticket: 'APP-3',
    });
    expect(alertFor(named, 'bharat', 'human', card)).toBeUndefined();
  });

  it('never notifies of what the person did, of other events, or an agent at all', () => {
    expect(
      alertFor(event('blocked', { question: 'Q' }, { actor: 'grace' }), 'grace', 'human'),
    ).toBeUndefined();
    expect(alertFor(event('created', { title: 'A' }), 'grace', 'human')).toBeUndefined();
    expect(
      alertFor(event('moved', { from: 'todo', to: 'done' }), 'grace', 'human'),
    ).toBeUndefined();
    expect(alertFor(event('blocked', { question: 'Q' }), 'agent:codex', 'human')).toBeUndefined();
    expect(alertFor(event('blocked', { question: 'Q' }), undefined, 'human')).toBeUndefined();
    expect(
      alertFor(event('blocked', { question: 'Q' }, { ticket: undefined }), 'grace', 'human'),
    ).toBeUndefined();
  });
});

describe('the choice', () => {
  it('is kept in this browser under the name the first load reads', () => {
    const items = new Map<string, string>();
    const store = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    };
    expect(alertsOn(store)).toBe(false);
    keepAlerts(store, true);
    expect(items.get(ALERTS_STORE)).toBe('on');
    expect(alertsOn(store)).toBe(true);
    keepAlerts(store, false);
    expect(alertsOn(store)).toBe(false);
    // main.tsx reads it by name, so the first load does not fetch this module to know.
    const main = readFileSync(
      join(import.meta.dirname, '..', '..', '..', 'web', 'main.tsx'),
      'utf8',
    );
    expect(main).toContain(`'${ALERTS_STORE}'`);
  });

  it('reads as off, and keeps nothing, when storage refuses', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(alertsOn(refusing)).toBe(false);
    expect(() => keepAlerts(refusing, true)).not.toThrow();
    expect(alertsOn(undefined)).toBe(false);
  });
});

describe('follow', () => {
  afterEach(() => unfollow());

  function page(held: Event[] = []) {
    const events = signal<Event[]>(held);
    const opened: string[] = [];
    const clara = {
      store: {
        events,
        me: signal<string | undefined>('grace'),
        config: computed(() => ({ review: { mode: 'human' } })),
        byId: computed(() => new Map([['APP-3', { title: 'Refunds' }]])),
      },
      router: { openTicket: (id: string) => opened.push(id) },
    } as unknown as Clara;
    const shown: { alert: Alert; open: () => void }[] = [];
    const state = { hidden: true, allowed: true };
    const host: AlertsHost = {
      hidden: () => state.hidden,
      allowed: () => state.allowed,
      show: (alert, open) => shown.push({ alert, open }),
      now: () => NOW,
    };
    /** Events arrive as the store takes them, newest first. */
    const arrive = (...fresh: Event[]) => {
      events.value = [...fresh.reverse(), ...events.value];
    };
    return { clara, host, shown, opened, state, arrive, events };
  }

  it('notifies of new events that need the person, oldest first, and opens the ticket on a click', () => {
    const p = page([event('blocked', { question: 'Held already' })]);
    follow(p.clara, p.host);
    expect(p.shown).toEqual([]);
    p.arrive(
      event('blocked', { question: 'First' }),
      event('created', { title: 'Nothing to say' }),
      event('commented', { text: '@grace', mentions: ['grace'] }),
    );
    expect(p.shown.map((item) => item.alert.title)).toEqual([
      'APP-3 needs your answer',
      'claude mentioned you on APP-3',
    ]);
    p.shown[0]?.open();
    expect(p.opened).toEqual(['APP-3']);
  });

  it('is quiet while the tab is shown, or once permission or the choice is gone', () => {
    const p = page();
    follow(p.clara, p.host);
    p.state.hidden = false;
    p.arrive(event('blocked', { question: 'Seen on the page' }));
    p.state.hidden = true;
    p.state.allowed = false;
    p.arrive(event('blocked', { question: 'Not allowed' }));
    expect(p.shown).toEqual([]);
    // What was passed over is not said later, when the tab is hidden again.
    p.state.allowed = true;
    p.arrive(event('blocked', { question: 'Now' }));
    expect(p.shown.map((item) => item.alert.body)).toEqual(['Now']);
  });

  it('passes over old events the page fetches to fill its feed', () => {
    const p = page();
    follow(p.clara, p.host);
    p.arrive(event('blocked', { question: 'Yesterday' }, { ts: '2026-11-23T09:00:00Z' }));
    expect(p.shown).toEqual([]);
  });

  it('follows once however often it is started, and stops when turned off', () => {
    const p = page();
    const stop = follow(p.clara, p.host);
    expect(follow(p.clara, p.host)).toBe(stop);
    p.arrive(event('blocked', { question: 'Once' }));
    expect(p.shown).toHaveLength(1);
    unfollow();
    p.arrive(event('blocked', { question: 'After' }));
    expect(p.shown).toHaveLength(1);
  });
});
