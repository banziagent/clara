/**
 * Everything that happened to a ticket, oldest first, with the full time of each (docs/DESIGN.md:
 * "absolute on hover and in the timeline"), and a box to comment at the end. Comments,
 * questions, answers and review notes show in full, as Markdown made safe.
 */
import { useRef, useState } from 'preact/hooks';
import type { Card, Event } from '../../client/types.js';
import { Markdown } from '../../components/markdown.js';
import { Button, Kbd, Mark } from '../../components/ui.js';
import { eventNote, eventText } from '../../lib/events.js';
import { actorName, fullTime, stampTime } from '../../lib/format.js';
import { MOD_KEY } from '../../lib/platform.js';
import { afterSend } from '../../lib/sent.js';
import { commentOn } from '../../state/actions.js';
import { useClara } from '../../state/context.js';
import { allowDrop, attachImages } from './paste.js';

/** How many events the panel reads; a ticket with more says so. */
export const TIMELINE_LIMIT = 200;

/** Kinds that say something someone wrote, drawn as a message rather than a line. */
const SPOKEN = new Set([
  'commented',
  'blocked',
  'answered',
  'completed',
  'approved',
  'rejected',
  'changes_requested',
  // The reason a person gave for a change (D-161).
  'updated',
  'refined',
  'moved',
]);

function Entry({ event }: { event: Event }) {
  const note = eventNote(event);
  const spoken = note !== undefined && SPOKEN.has(event.kind);
  return (
    <li class={spoken ? 'timeline-item timeline-item-spoken' : 'timeline-item'}>
      <p class="timeline-line">
        <Mark actor={event.actor} size="sm" />
        <span class="timeline-who">{actorName(event.actor)}</span>{' '}
        <span class="timeline-what">{eventText(event, 80, !spoken)}</span>
        <time class="timeline-when" dateTime={event.ts} title={fullTime(event.ts)}>
          {stampTime(event.ts)}
        </time>
      </p>
      {spoken ? <Markdown text={note} class="timeline-note" /> : null}
    </li>
  );
}

export function Timeline({
  events,
  more,
}: {
  events: readonly Event[] | undefined;
  more: boolean;
}) {
  if (events === undefined) return <ol class="timeline" aria-busy="true" />;
  if (events.length === 0) return <p class="panel-none">Nothing has happened yet.</p>;
  return (
    <>
      {more ? <p class="panel-none">Showing the latest {TIMELINE_LIMIT} events.</p> : null}
      <ol class="timeline">
        {events.map((event) => (
          <Entry key={event.id} event={event} />
        ))}
      </ol>
    </>
  );
}

/** The comment box at the foot of the panel; what is typed outlives the panel closing. */
export function CommentBox({ card }: { card: Card }) {
  const clara = useClara();
  const draft = `comment:${card.id}`;
  const [text, setText] = useState(clara.ui.drafts.get(draft) ?? '');
  const [sending, setSending] = useState(false);
  // What the box holds now, for a send that finishes after more was typed.
  const latest = useRef(text);
  const id = `${card.id}-comment`;

  const keep = (value: string) => {
    latest.current = value;
    setText(value);
    if (value === '') clara.ui.drafts.delete(draft);
    else clara.ui.drafts.set(draft, value);
  };

  const send = async () => {
    const typed = text;
    const value = typed.trim();
    if (value === '' || sending) return;
    setSending(true);
    const sent = await commentOn(clara, card, value);
    setSending(false);
    if (sent) keep(afterSend(latest.current, typed));
  };

  return (
    <form
      class="comment"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label class="visually-hidden" for={id}>
        Comment on {card.id}
      </label>
      <textarea
        id={id}
        class="textarea comment-box"
        rows={3}
        value={text}
        placeholder="Comment; @name brings someone in"
        onInput={(event) => keep(event.currentTarget.value)}
        onPaste={(event) => attachImages(event, clara, card.id, keep)}
        onDrop={(event) => attachImages(event, clara, card.id, keep)}
        onDragOver={allowDrop}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div class="comment-actions">
        <span class="comment-hint">
          <Kbd>{MOD_KEY}</Kbd> <Kbd>Enter</Kbd> sends
        </span>
        <Button size="sm" kind="primary" type="submit" disabled={text.trim() === '' || sending}>
          Comment
        </Button>
      </div>
    </form>
  );
}
