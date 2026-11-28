/**
 * The note a chat leaves in the brain when its work is handed in (D-171): what was done, the
 * files, the checks, the questions people answered and what reviewers asked for, with links to
 * the ticket, its epic and the people. A later hand-in of the same ticket adds a round to the
 * same note, so the whole story of a ticket's chats reads in one place.
 */
import { slugify } from '../model/ids.js';
import type { Event } from '../model/types.js';

export const CONVERSATIONS_FOLDER = 'conversations';

export interface HandIn {
  id: string;
  title: string;
  epic?: string;
  /** Who handed it in: a person's name or `agent:<name>`. */
  by: string;
  day: string;
  started?: string;
  ended: string;
  summary: string;
  commit?: string;
  branch?: string;
  pr?: string;
  files: string[];
  criteria: { text: string; done: boolean }[];
  answers: { question?: string; answer: string; by: string }[];
  reviews: { text: string; by: string }[];
}

/** `conversations/2026-11-27-GEN-12-add-email-sign-in.md`. */
export function conversationPath(day: string, id: string, title: string): string {
  const slug = slugify(title);
  return `${CONVERSATIONS_FOLDER}/${day}-${id}${slug === '' ? '' : `-${slug}`}.md`;
}

/** The ticket's conversation note among `paths`, if a chat on it left one already. */
export function conversationOf(paths: readonly string[], id: string): string | undefined {
  const pattern = new RegExp(
    `^${CONVERSATIONS_FOLDER}/\\d{4}-\\d{2}-\\d{2}-${id.replace(/[^A-Z0-9-]/g, '')}(-[^/]*)?\\.md$`,
  );
  return paths.filter((path) => pattern.test(path)).sort()[0];
}

/** `[[agents/claude|claude]]` for an agent, `[[people/ada|ada]]` for a person. */
export function actorLink(actor: string): string {
  if (actor.startsWith('agent:')) {
    const name = actor.slice('agent:'.length);
    return `[[agents/${name}|${name}]]`;
  }
  return actor === 'system' ? 'Clara' : `[[people/${actor}|${actor}]]`;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function round(number: number, hand: HandIn): string[] {
  const lines = [
    `## Round ${number}, ${hand.day}`,
    '',
    '### What was done',
    '',
    hand.summary.trim(),
  ];
  if (hand.files.length > 0) {
    lines.push('', '### Files', '', ...hand.files.map((file) => `- \`${file}\``));
  }
  const handed: string[] = [];
  if (hand.commit !== undefined) handed.push(`commit \`${hand.commit.slice(0, 12)}\``);
  if (hand.branch !== undefined) handed.push(`branch \`${hand.branch}\``);
  if (hand.pr !== undefined) handed.push(`pull request ${hand.pr}`);
  if (handed.length > 0) {
    lines.push('', '### Handed in', '', `On ${handed.join(', ')}, with the board’s checks passed.`);
  }
  if (hand.criteria.length > 0) {
    lines.push(
      '',
      '### Acceptance criteria',
      '',
      ...hand.criteria.map((item) => `- [${item.done ? 'x' : ' '}] ${oneLine(item.text)}`),
    );
  }
  if (hand.answers.length > 0) {
    lines.push('', '### Questions and answers', '');
    for (const item of hand.answers) {
      if (item.question !== undefined) lines.push(`- Asked: ${oneLine(item.question)}`);
      lines.push(`  ${actorLink(item.by)} answered: ${oneLine(item.answer)}`);
    }
  }
  if (hand.reviews.length > 0) {
    lines.push(
      '',
      '### What the review asked for',
      '',
      ...hand.reviews.map((item) => `- ${actorLink(item.by)}: ${oneLine(item.text)}`),
    );
  }
  return lines;
}

/** The first note of a ticket's chats. */
export function conversationNote(hand: HandIn): string {
  const front = [
    '---',
    `title: ${JSON.stringify(`${hand.id}: ${oneLine(hand.title)}`)}`,
    'type: conversation',
    `ticket: ${hand.id}`,
    `by: ${JSON.stringify(hand.by)}`,
    ...(hand.started === undefined ? [] : [`started: ${JSON.stringify(hand.started)}`]),
    `ended: ${JSON.stringify(hand.ended)}`,
    'tags: [conversation]',
    '---',
  ];
  const about = [
    `The chat on [[${hand.id}]] by ${actorLink(hand.by)}`,
    hand.epic === undefined ? '' : `, part of [[${hand.epic}]]`,
    '. Clara wrote this when the work was handed in; add what the summary leaves out.',
  ].join('');
  return `${[...front, `# ${hand.id}: ${oneLine(hand.title)}`, '', about, '', ...round(1, hand)].join('\n')}\n`;
}

/** The note with one more round: the ticket was handed in again. */
export function withRound(current: string, hand: HandIn): string {
  const rounds = current.match(/^## Round \d+/gm)?.length ?? 0;
  return `${current.replace(/\s*$/, '')}\n\n${round(rounds + 1, hand).join('\n')}\n`;
}

const said = (event: Event, key: string): string | undefined => {
  const value = event.data?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
};

/**
 * From the ticket's events, oldest first, what this round of work saw: when it was first
 * claimed, and the questions answered and review notes given since it was last handed in.
 */
export function roundOf(
  events: readonly Event[],
  id: string,
): Pick<HandIn, 'answers' | 'reviews'> & { started?: string } {
  const own = events.filter((event) => event.ticket === id);
  let from = 0;
  for (const [at, event] of own.entries()) if (event.kind === 'completed') from = at + 1;
  const since = own.slice(from);
  const claimed = own.find((event) => event.kind === 'claimed');
  const answers: HandIn['answers'] = [];
  const reviews: HandIn['reviews'] = [];
  for (const event of since) {
    // What the review asked for after the last hand-in is what this round answered.
    if (event.kind === 'changes_requested' || event.kind === 'rejected') {
      const note = said(event, 'note');
      if (note !== undefined) reviews.push({ text: note, by: event.actor });
      continue;
    }
    if (event.kind !== 'answered') continue;
    const answer = said(event, 'answer');
    if (answer === undefined) continue;
    const question = said(event, 'question');
    answers.push({ answer, by: event.actor, ...(question === undefined ? {} : { question }) });
  }
  return { answers, reviews, ...(claimed === undefined ? {} : { started: claimed.ts }) };
}
