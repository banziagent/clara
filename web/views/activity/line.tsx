/**
 * One event as a line of the activity feed: who, what, the ticket as a link where it falls in
 * the sentence, and when. Plain text: the words an event carries were written by agents and
 * strangers, and the ticket shows them in full, as Markdown made safe.
 */
import type { Event } from '../../client/types.js';
import { Hidden, Mark } from '../../components/ui.js';
import { eventParts } from '../../lib/events.js';
import { actorName, fullTime, isAgent } from '../../lib/format.js';
import { formatRoute } from '../../state/router.js';
import { clockTime } from './facts.js';

export function Line({ event, title }: { event: Event; title: string | undefined }) {
  const { before, after } = eventParts(event, 120);
  return (
    <li class="activity-item">
      <Mark actor={event.actor} size="sm" />
      <p class="activity-line">
        <span class="activity-who">{actorName(event.actor)}</span>
        {isAgent(event.actor) ? <Hidden> (agent)</Hidden> : null} {before}
        {event.ticket === undefined ? null : (
          <>
            {' '}
            <a
              class="activity-ticket"
              href={formatRoute({ view: 'activity', params: {}, ticket: event.ticket })}
            >
              {event.ticket}
            </a>
            {/* A ticket's creation already quotes its title. */}
            {title === undefined || event.kind === 'created' ? null : (
              <span class="activity-title"> {title}</span>
            )}
          </>
        )}
        {after}
      </p>
      <time class="activity-when" dateTime={event.ts} title={fullTime(event.ts)}>
        {clockTime(event.ts)}
      </time>
    </li>
  );
}
