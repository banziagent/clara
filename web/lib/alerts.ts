/**
 * Browser notifications (SPEC D14): while the board's tab is hidden, the browser shows a
 * notification when something waits on the person looking at it: a ticket blocked on a
 * question, work handed in for their review, or a comment that mentions them. A person turns
 * them on in Settings, and the browser asks their permission only then, on their click; the
 * choice is kept in this browser alone. Nothing leaves the machine: the page already follows
 * the board's live events from the server that served it, and the notification is the
 * browser's own.
 *
 * Fetched only once they are on, so the first load does not carry it.
 */
import { effect } from '@preact/signals';
import type { Card, Config, Event } from '../client/types.js';
import type { Clara } from '../state/context.js';

/** Where the choice is kept in this browser. */
export const ALERTS_STORE = 'clara.notifications';

/** What one notification says, and the ticket a click on it opens. */
export interface Alert {
  title: string;
  body: string;
  ticket: string;
}

/** An event older than this when it reaches the page happened before it was following. */
const FRESH_MS = 60_000;

/** The first line of some text, short enough for a notification. */
function shortLine(text: unknown): string {
  if (typeof text !== 'string') return '';
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/**
 * The notification `event` calls for, for `me` on a board whose review mode is `review`, or
 * nothing. Only a person is notified, and never of what they did themselves. What it says
 * follows what needs the person (`activity.inbox`): every blocked ticket asks the people, work
 * in review waits for a person when people review, and a mention names them.
 */
export function alertFor(
  event: Event,
  me: string | undefined,
  review: Config['review']['mode'] | undefined,
  card?: Pick<Card, 'title'>,
): Alert | undefined {
  const ticket = event.ticket;
  if (ticket === undefined || me === undefined || me.startsWith('agent:')) return undefined;
  if (event.actor === me) return undefined;
  const data = event.data ?? {};
  const title = card?.title ?? '';
  if (event.kind === 'blocked') {
    const asked = shortLine(data.question) || shortLine(data.reason);
    return { title: `${ticket} needs your answer`, body: asked || title, ticket };
  }
  if (data.to === 'in_review' && data.from !== 'in_review' && review === 'human') {
    return { title: `${ticket} is waiting for your review`, body: title, ticket };
  }
  const mentions = data.mentions;
  if (event.kind === 'commented' && Array.isArray(mentions) && mentions.includes(me)) {
    return {
      title: `${event.actor.replace(/^agent:/, '')} mentioned you on ${ticket}`,
      body: shortLine(data.text) || title,
      ticket,
    };
  }
  return undefined;
}

/** Whether a person turned notifications on in this browser. */
export function alertsOn(store: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return store?.getItem(ALERTS_STORE) === 'on';
  } catch {
    return false;
  }
}

/** Keeps the choice in this browser; it holds until the page closes when storage is off. */
export function keepAlerts(
  store: Pick<Storage, 'setItem' | 'removeItem'> | undefined,
  on: boolean,
) {
  try {
    if (on) store?.setItem(ALERTS_STORE, 'on');
    else store?.removeItem(ALERTS_STORE);
  } catch {
    // Not remembered in this browser.
  }
}

/** What following needs from the browser, so a test can stand in for it. */
export interface AlertsHost {
  /** Whether the person is looking at another tab or window. */
  hidden(): boolean;
  /** Whether to notify now: permission given and the choice still on. */
  allowed(): boolean;
  show(alert: Alert, open: () => void): void;
  now(): number;
}

function browserHost(): AlertsHost {
  return {
    hidden: () => document.visibilityState === 'hidden',
    allowed: () => {
      let store: Storage | undefined;
      try {
        store = window.localStorage;
      } catch {
        store = undefined;
      }
      return Notification.permission === 'granted' && (store === undefined || alertsOn(store));
    },
    show(alert, open) {
      // The tag keeps one notification per ticket: a second question replaces the first.
      const shown = new Notification(alert.title, {
        body: alert.body,
        tag: `clara-${alert.ticket}`,
      });
      shown.onclick = () => {
        window.focus();
        open();
        shown.close();
      };
    },
    now: () => Date.now(),
  };
}

let stopping: (() => void) | undefined;

/**
 * Notifies of each new event that needs the person, from now on, until `stop` is called. The
 * events the page already holds, and those it fetches to fill its feed, happened before and
 * are passed over. Called again, it keeps the one that is running.
 */
export function follow(clara: Clara, host: AlertsHost = browserHost()): () => void {
  if (stopping !== undefined) return stopping;
  const seen = new Set(clara.store.events.peek().map((event) => event.id));
  const since = host.now() - FRESH_MS;
  const dispose = effect(() => {
    const events = clara.store.events.value;
    const fresh = events.filter((event) => !seen.has(event.id));
    for (const event of fresh) seen.add(event.id);
    if (fresh.length === 0 || !host.hidden() || !host.allowed()) return;
    const me = clara.store.me.peek();
    const review = clara.store.config.peek()?.review.mode;
    // Oldest first, so the notifications come in the order things happened.
    for (const event of [...fresh].reverse()) {
      if (Date.parse(event.ts) < since) continue;
      const card =
        event.ticket === undefined ? undefined : clara.store.byId.peek().get(event.ticket);
      const alert = alertFor(event, me, review, card);
      if (alert !== undefined) host.show(alert, () => clara.router.openTicket(alert.ticket));
    }
  });
  stopping = () => {
    dispose();
    stopping = undefined;
  };
  return stopping;
}

/** Stops following, as turning them off does. */
export function unfollow(): void {
  stopping?.();
}
