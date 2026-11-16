/** A page's parts made by hand: a board, a client that serves it, an address bar and a store. */
import type { Answer, BoardValue, Card, ClaraClient, Follower } from '../../../web/client/types.js';
import type { Clara } from '../../../web/state/context.js';
import { createRouter } from '../../../web/state/router.js';
import { createStore, type StoreOptions } from '../../../web/state/store.js';
import { createUi } from '../../../web/state/ui.js';

export function card(id: string, extra: Partial<Card> = {}): Card {
  return {
    id,
    title: `Ticket ${id}`,
    type: 'task',
    status: 'todo',
    priority: 'p2',
    labels: [],
    depends_on: [],
    links: { relates: [], duplicates: [] },
    rank: id,
    created: '2026-11-17T10:00:00.000Z',
    updated: '2026-11-17T10:00:00.000Z',
    criteria: { done: 0, total: 0 },
    waiting_for: [],
    ...extra,
  } as Card;
}

export function board(tickets: Card[], extra: Partial<BoardValue> = {}): BoardValue {
  return {
    version: 'v1',
    tickets,
    config: { key: 'CLA', name: 'Clara', people: ['ada', 'bharat'], wip_limits: {} } as never,
    sprints: [],
    releases: [],
    agents: [{ name: 'claude' } as never],
    views: [],
    problems: [],
    ...extra,
  };
}

/**
 * A page following `value`, with every call recorded and answered by `answer`. `options` go
 * to the store, so a test can show the board as a snapshot that cannot be changed.
 */
export function fakePage(
  value: BoardValue,
  answer: (name: string, input: Record<string, unknown>) => unknown = () => ({}),
  options: StoreOptions = {},
) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  let hash = '#/board';
  const listeners = new Set<() => void>();
  const client: ClaraClient = {
    session: async () => ({ actor: 'ada', version: '0.1.0' }),
    async call<T>(name: string, input: Record<string, unknown> = {}) {
      calls.push({ name, input });
      if (name === 'activity.inbox') {
        return {
          value: { blocked: [], review: [], mentions: [] },
          version: 'v1',
          changed: false,
          events: [],
          warnings: [],
        } as unknown as Answer<T>;
      }
      if (name === 'run.list') {
        return {
          value: {
            runs: [],
            total: 0,
            going: 0,
            day: { ceiling: 20, spent: 0, reserved: 0, left: 20, frees: null },
            waiting: [],
          },
          version: 'v1',
          changed: false,
          events: [],
          warnings: [],
        } as unknown as Answer<T>;
      }
      if (name === 'activity.list') {
        return {
          value: { events: [] },
          version: 'v1',
          changed: false,
          events: [],
          warnings: [],
        } as unknown as Answer<T>;
      }
      return {
        value: answer(name, input),
        version: 'v2',
        changed: true,
        events: [`EV${calls.length}`],
        warnings: [],
      } as Answer<T>;
    },
    follow(follower: Follower) {
      follower.connection('live');
      follower.board(value);
      return { reconnect() {}, close() {} };
    },
  };
  const store = createStore(client, options);
  const router = createRouter(
    {
      get hash() {
        return hash;
      },
      assign(next) {
        hash = next;
        for (const on of listeners) on();
      },
      replace(next) {
        hash = next;
      },
    },
    (on) => {
      listeners.add(on);
      return () => listeners.delete(on);
    },
  );
  const clara: Clara = { store, router, ui: createUi() };
  store.start();
  return { clara, calls, hash: () => hash, stop: () => store.stop() };
}

/** A key press as a browser would send it, with nothing held and nothing focused. */
export function press(
  key: string,
  extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; target: unknown }> = {},
) {
  const event = {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: { tagName: 'BODY' },
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    ...extra,
  };
  return event;
}

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
