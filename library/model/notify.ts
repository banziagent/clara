/**
 * Which events a `notify` target is sent (SPEC D14). A target lists names in `on`: the kind
 * of an event, a status a ticket moves to, or one of two names for what people most often
 * want to hear about and no single kind says. Doctor reports a name that is none of these, as
 * it would never match; the board still loads, so a newer Clara's name does not break it.
 */
import { closest } from '../errors.js';
import { RUN_OUTCOMES } from './run.js';
import { type Config, EVENT_KINDS, type Event, STATUSES } from './types.js';

/** How a run ended when it ended badly: it did not hand work in, and nobody stopped it. */
const FAILED_OUTCOMES: ReadonlySet<string> = new Set(
  RUN_OUTCOMES.filter(
    (outcome) => outcome === 'failed' || outcome === 'limit' || outcome === 'crashed',
  ),
);

/** Names that are neither a kind nor a status. */
const DERIVED = {
  /** A run that failed, crashed or stopped at a limit. */
  run_failed: (event: Event) =>
    event.kind === 'run_finished' && FAILED_OUTCOMES.has(String(event.data?.outcome)),
  /** A comment that names someone with `@`. */
  mentioned: (event: Event) =>
    event.kind === 'commented' &&
    Array.isArray(event.data?.mentions) &&
    (event.data.mentions as unknown[]).length > 0,
} as const;

/** Every name `on` can hold, for doctor and for the docs. */
export const NOTIFY_EVENTS: readonly string[] = [
  ...new Set<string>([...EVENT_KINDS, ...STATUSES, ...Object.keys(DERIVED)]),
];

/**
 * True when `name` covers the event: its kind is `name`, it moved a ticket into the status
 * `name`, or it is what a derived name stands for. `blocked` is both a kind and a status, and
 * matches a ticket blocked either way.
 */
export function notifyMatches(name: string, event: Event): boolean {
  if (event.kind === name) return true;
  const derived = DERIVED[name as keyof typeof DERIVED];
  if (derived !== undefined) return derived(event);
  const data = event.data ?? {};
  return (
    event.ticket !== undefined &&
    (STATUSES as readonly string[]).includes(name) &&
    data.to === name &&
    data.from !== name
  );
}

/** The events of one change a target is sent, in the order they happened. */
export function eventsFor(on: readonly string[], events: readonly Event[]): Event[] {
  return events.filter((event) => on.some((name) => notifyMatches(name, event)));
}

/** Names in `notify` that match no event, each with the target it is in and a likely meaning. */
export function unknownNotifyEvents(
  config: Pick<Config, 'notify'>,
): { target: number; name: string; meant?: string }[] {
  return config.notify.flatMap((target, index) =>
    target.on
      .filter((name) => !NOTIFY_EVENTS.includes(name))
      .map((name) => {
        const meant = closest(name, NOTIFY_EVENTS);
        return { target: index + 1, name, ...(meant === undefined ? {} : { meant }) };
      }),
  );
}

/**
 * A webhook as Clara says it in a warning or a list: where it goes, never what lets a message
 * in. A webhook's path or query usually is its secret (Slack's, Discord's and Telegram's all
 * are), so only the scheme and host are shown, and an address read from the environment is
 * named by its variable.
 */
export function webhookLabel(webhook: string): string {
  if (webhook.startsWith('env:')) return `the address in ${webhook.slice(4)}`;
  try {
    const url = new URL(webhook);
    const rest = url.pathname === '/' && url.search === '' && url.hash === '';
    return `${url.protocol}//${url.host}${rest ? '' : '/…'}`;
  } catch {
    return 'an address that is not one';
  }
}
