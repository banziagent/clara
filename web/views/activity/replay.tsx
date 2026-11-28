/**
 * Replay (SPEC D7, D11): the board at any past moment, rebuilt from the log by `board.at`, with
 * a scrubber whose stops are the moments the feed shows something changed, so each step is one
 * change. The moment lives in the address (`#/activity?at=2026-11-12T15:04:09Z`), so a past
 * board can be linked, and a day alone (`?at=2026-11-12`) means the end of it, in UTC, as
 * `clara board --at` reads it. Fetched the first time it is shown.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Event } from '../../client/types.js';
import { Button, Chip, EmptyState, Hidden, Mark, Skeleton } from '../../components/ui.js';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  PauseIcon,
  PlayIcon,
  StatusIcon,
} from '../../icons.js';
import { actorName, plural, stampTime, statusLabel } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { useReading } from '../reading.js';
import { Line } from './line.js';
import {
  changedAt,
  columnsOf,
  momentOf,
  type PastTicket,
  position,
  type Stop,
  stopAt,
  stopsOf,
} from './moments.js';

interface BoardAt {
  at: string;
  first: string | null;
  last: string | null;
  tickets: PastTicket[];
}

/** How long Play shows each change before the next. */
export const STEP_MS = 800;
/** The most of one moment's changes listed under the scrubber; a plan applied can make dozens. */
const LISTED = 5;

/** Where the keyboard goes when the replay opens or closes, set by whoever opened or closed it. */
export interface ReplayFocus {
  current: 'slider' | 'replay' | null;
}

function Changes({ stop, titles }: { stop: Stop; titles: ReadonlyMap<string, { title: string }> }) {
  const shown = stop.events.slice(0, LISTED);
  const rest = stop.events.length - shown.length;
  return (
    <>
      <ol class="activity-list replay-changes">
        {shown.map((event) => (
          <Line
            key={event.id}
            event={event}
            title={event.ticket === undefined ? undefined : titles.get(event.ticket)?.title}
          />
        ))}
      </ol>
      {rest > 0 ? (
        <p class="replay-note">And {plural(rest, 'more change')} at the same moment.</p>
      ) : null}
    </>
  );
}

function PastBoard({ tickets, changed }: { tickets: PastTicket[]; changed: Set<string> }) {
  return (
    <div class="replay-board">
      {columnsOf(tickets).map((column) => (
        <section
          key={column.status}
          class="replay-column"
          aria-labelledby={`replay-${column.status}`}
        >
          <h3 class="replay-column-head" id={`replay-${column.status}`}>
            <StatusIcon status={column.status} />
            {statusLabel(column.status)}
            <span class="replay-count">{column.tickets.length}</span>
          </h3>
          {column.tickets.length === 0 ? (
            <p class="replay-none">None</p>
          ) : (
            <ul class="replay-tickets">
              {column.tickets.map((ticket) => (
                <li
                  key={ticket.id}
                  class={changed.has(ticket.id) ? 'replay-ticket replay-changed' : 'replay-ticket'}
                >
                  <p class="replay-ticket-text">
                    <a
                      class="replay-ticket-id"
                      href={formatRoute({ view: 'activity', params: {}, ticket: ticket.id })}
                    >
                      {ticket.id}
                    </a>{' '}
                    {ticket.title}
                  </p>
                  {changed.has(ticket.id) ? <Chip>Changed</Chip> : null}
                  {ticket.assignee === undefined ? null : (
                    <>
                      <Mark actor={ticket.assignee} size="sm" />
                      <Hidden>, with {actorName(ticket.assignee)}</Hidden>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

export function Replay({
  events,
  more,
  focus,
}: {
  /** The feed, newest first: its moments are the scrubber's stops. */
  events: Event[];
  /** Whether the log holds older events than these. */
  more: boolean;
  focus: ReplayFocus;
}) {
  const clara = useClara();
  const { store, router } = clara;
  const at = router.route.value.params.at ?? '';
  const version = store.board.value?.version ?? '';
  const stops = useMemo(() => stopsOf(events), [events]);
  const moment = momentOf(at);
  const index = moment === undefined ? -1 : stopAt(stops, moment);
  const shownStop = index < 0 ? undefined : stops[index];
  const reading = useReading<BoardAt>(clara, 'replay', 'board.at', { at }, `${at}@${version}`);
  const [playing, setPlaying] = useState(false);
  const slider = useRef<HTMLInputElement>(null);
  const words = position(index, stops.length, more);
  // While Play runs the position line is not live, as a change every step would be read out
  // over itself; where it stopped is said once, through the board's live region.
  const stop = () => {
    setPlaying(false);
    store.say(words);
  };

  const go = (next: number) => {
    const target = stops[Math.max(0, Math.min(stops.length - 1, next))];
    if (target !== undefined) router.setParams({ at: target.ts });
  };
  const leave = () => {
    focus.current = 'replay';
    router.setParams({ at: '' });
  };

  useEffect(() => {
    if (focus.current !== 'slider') return;
    focus.current = null;
    slider.current?.focus();
  }, [focus]);

  // Playing shows one change after another and stops at the newest.
  useEffect(() => {
    if (!playing) return;
    if (index >= stops.length - 1) {
      stop();
      return;
    }
    const timer = setTimeout(() => go(index + 1), STEP_MS);
    return () => clearTimeout(timer);
  });

  if (moment === undefined) {
    return (
      <EmptyState
        title="That link names no moment."
        action={<Button onClick={leave}>Back to now</Button>}
      >
        A moment is a day, such as 2026-11-12, or a time with its zone, such as
        2026-11-12T15:00:00Z.
      </EmptyState>
    );
  }
  if (reading !== undefined && isRefusal(reading)) {
    return (
      <EmptyState title={reading.message} action={<Button onClick={leave}>Back to now</Button>}>
        {reading.hint}
      </EmptyState>
    );
  }
  if (stops.length === 0) {
    return (
      <EmptyState
        title="Nothing has happened yet, so there is nothing to replay."
        action={<Button onClick={leave}>Back to now</Button>}
      >
        Each change people and agents make is a moment to come back to.
      </EmptyState>
    );
  }

  const first = stops[0] as Stop;
  const last = stops.at(-1) as Stop;
  const iso = new Date(moment).toISOString();
  const titles = store.byId.value;
  return (
    <>
      <section class="replay" aria-labelledby="replay-heading">
        <div class="replay-head">
          <h2 class="replay-heading" id="replay-heading">
            The board at <time dateTime={iso}>{stampTime(iso)}</time>
          </h2>
          <Button size="sm" icon={<CloseIcon />} onClick={leave}>
            Back to now
          </Button>
        </div>
        <div class="replay-controls">
          <Button
            size="sm"
            kind="quiet"
            icon={<ChevronLeftIcon />}
            aria-label="Earlier change"
            aria-disabled={index <= 0 ? 'true' : undefined}
            onClick={() => {
              if (index > 0) go(index - 1);
            }}
          />
          <input
            ref={slider}
            class="replay-slider"
            type="range"
            // Before the first change is a stop of its own, so the keys go on from there.
            min={Math.min(0, index)}
            max={stops.length - 1}
            step={1}
            value={index}
            aria-label="Moment"
            aria-valuetext={
              shownStop === undefined ? words : `${stampTime(shownStop.ts)}. ${words}`
            }
            onInput={(event) => go(Number(event.currentTarget.value))}
          />
          <Button
            size="sm"
            kind="quiet"
            icon={<ChevronRightIcon />}
            aria-label="Later change"
            aria-disabled={index >= stops.length - 1 ? 'true' : undefined}
            onClick={() => {
              if (index < stops.length - 1) go(index + 1);
            }}
          />
          <Button
            size="sm"
            icon={playing ? <PauseIcon /> : <PlayIcon />}
            onClick={() => {
              if (playing) {
                stop();
                return;
              }
              if (index >= stops.length - 1) go(0);
              setPlaying(true);
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </Button>
        </div>
        <p class="replay-range">
          <time dateTime={first.ts}>{stampTime(first.ts)}</time>
          <time dateTime={last.ts}>{stampTime(last.ts)}</time>
        </p>
        <p class="replay-position" aria-live={playing ? 'off' : 'polite'}>
          {words}
        </p>
        {shownStop === undefined ? null : <Changes stop={shownStop} titles={titles} />}
      </section>
      {reading === undefined ? (
        <div class="replay-board" aria-busy="true">
          <Skeleton />
        </div>
      ) : (
        <PastBoard tickets={reading.tickets} changed={changedAt(shownStop)} />
      )}
    </>
  );
}
