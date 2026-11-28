/**
 * What a resumed chat is told first (D-171): what people did on its ticket while it was away.
 * Review notes, answers, comments, moves and edits by anyone but the chat itself, oldest first,
 * so the agent carries on from the board as it is now and not as it left it.
 */
import type { Event } from '../model/types.js';

/** At most this many lines; the rest are counted. */
export const SINCE_LIMIT = 12;
const LINE = 400;

const said = (event: Event, key: string): string | undefined => {
  const value = event.data?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
};

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > LINE ? `${line.slice(0, LINE - 1)}…` : line;
};

const who = (actor: string) => (actor === 'system' ? 'Clara' : actor);

function lineFor(event: Event): string | undefined {
  const by = who(event.actor);
  switch (event.kind) {
    case 'changes_requested': {
      const note = said(event, 'note');
      return `${by} asked for changes${note === undefined ? '.' : `: ${short(note)}`}`;
    }
    case 'rejected': {
      const note = said(event, 'note');
      return `${by} rejected the work${note === undefined ? '.' : `: ${short(note)}`}`;
    }
    case 'answered': {
      const answer = said(event, 'answer');
      const question = said(event, 'question');
      if (answer === undefined) return undefined;
      return `${by} answered${question === undefined ? '' : ` "${short(question)}"`}: ${short(answer)}`;
    }
    case 'commented': {
      const text = said(event, 'text');
      return text === undefined ? undefined : `${by} commented: ${short(text)}`;
    }
    case 'moved': {
      const to = said(event, 'to');
      const why = said(event, 'why');
      if (to === undefined) return undefined;
      return `${by} moved it to ${to.replace('_', ' ')}${why === undefined ? '.' : `: ${short(why)}`}`;
    }
    case 'updated':
    case 'refined': {
      const fields = event.data?.fields;
      if (!Array.isArray(fields) || fields.length === 0) return undefined;
      const why = said(event, 'why');
      return `${by} changed the ${fields.join(', ')}${why === undefined ? '.' : `: ${short(why)}`}`;
    }
    case 'approved':
      return `${by} approved the work.`;
    default:
      return undefined;
  }
}

/**
 * The message for a chat on `ticket` that `self` last left at `since`, or undefined when no one
 * else did anything worth saying.
 */
export function sinceLastTime(
  events: readonly Event[],
  ticket: string,
  since: string,
  self: string,
): string | undefined {
  const from = Date.parse(since);
  const lines = events
    .filter(
      (event) => event.ticket === ticket && Date.parse(event.ts) > from && event.actor !== self,
    )
    .map(lineFor)
    .filter((line): line is string => line !== undefined);
  if (lines.length === 0) return undefined;
  const shown = lines.slice(-SINCE_LIMIT);
  const more = lines.length - shown.length;
  return [
    `Since this chat last ran on ${ticket}:`,
    '',
    ...(more > 0 ? [`- ${more} earlier ${more === 1 ? 'change' : 'changes'}, not listed.`] : []),
    ...shown.map((line) => `- ${line}`),
    '',
    'Read the ticket again with clara_context before you carry on, and answer what was asked.',
  ].join('\n');
}
