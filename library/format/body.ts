/**
 * The parts of a Markdown body that Clara reads and rewrites: its sections, and the
 * checklist under "Acceptance criteria". Everything else in a body belongs to whoever wrote
 * it and is passed through untouched. Headings and checklist items inside fenced code are
 * text, not structure.
 */
import type { Criterion } from '../model/types.js';

export const CRITERIA_TITLE = 'Acceptance criteria';
export const HANDOFF_TITLE = 'Handoff';
/** What a person first wrote, kept when the ticket is refined (D-160). */
export const ORIGINAL_TITLE = 'Original';

/** Titles people use for the criteria section. The first is what Clara writes. */
const CRITERIA_TITLES = [CRITERIA_TITLE, 'Acceptance', 'Criteria'];

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ITEM = /^(\s*[-*+][ \t]+\[)([ xX])(\][ \t]+)(.*)$/;

interface Heading {
  line: number;
  level: number;
  title: string;
}

interface Outline {
  lines: string[];
  headings: Heading[];
  /** True for every line that is inside a fenced code block, fences included. */
  fenced: boolean[];
  /** The marker of a code block that is opened and never closed, such as three backticks. */
  open: string | undefined;
}

function outline(body: string): Outline {
  const lines = body.split('\n');
  const headings: Heading[] = [];
  const fenced: boolean[] = [];
  let open: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const mark = FENCE.exec(line)?.[1];
    if (open !== undefined) {
      fenced.push(true);
      const closes =
        mark !== undefined &&
        mark.charAt(0) === open.charAt(0) &&
        mark.length >= open.length &&
        line.trim() === mark;
      if (closes) open = undefined;
      continue;
    }
    if (mark !== undefined) {
      open = mark;
      fenced.push(true);
      continue;
    }
    fenced.push(false);
    const heading = HEADING.exec(line);
    if (heading) {
      headings.push({
        line: i,
        level: (heading[1] as string).length,
        title: (heading[2] as string).trim(),
      });
    }
  }
  return { lines, headings, fenced, open };
}

function sameTitle(a: string, b: string): boolean {
  const clean = (text: string) => text.replace(/:$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return clean(a) === clean(b);
}

interface Span {
  heading: Heading;
  /** The first line after the section: the next heading of the same or a higher level. */
  end: number;
}

function findSpan(doc: Outline, titles: readonly string[]): Span | undefined {
  const index = doc.headings.findIndex((h) => titles.some((title) => sameTitle(h.title, title)));
  if (index === -1) return undefined;
  const heading = doc.headings[index] as Heading;
  const next = doc.headings.slice(index + 1).find((h) => h.level <= heading.level);
  return { heading, end: next ? next.line : doc.lines.length };
}

/**
 * Text that ends inside a code block swallows whatever is written after it. Closing the block
 * keeps the next section a section.
 */
function closeFences(text: string): string {
  const open = outline(text).open;
  return open === undefined ? text : `${text.trimEnd()}\n${open}`;
}

function joinParts(parts: readonly string[]): string {
  return parts
    .map((part) => part.replace(/^\n+/, '').trimEnd())
    .filter((part) => part !== '')
    .join('\n\n');
}

export interface Section {
  title: string;
  /** 1 for `#`, 2 for `##` and so on. */
  level: number;
  content: string;
}

/** Every section of the body in order. Text before the first heading is not a section. */
export function sections(body: string): Section[] {
  const doc = outline(body);
  return doc.headings.map((heading, index) => {
    const next = doc.headings[index + 1];
    const end = next ? next.line : doc.lines.length;
    return {
      title: heading.title,
      level: heading.level,
      content: doc.lines
        .slice(heading.line + 1, end)
        .join('\n')
        .trim(),
    };
  });
}

/**
 * The text under a title already shown. A page or note written by hand goes by its first `# `
 * heading (format/records.ts, `plainTitle`), so when the text opens with that heading, a reader
 * that prints the title drops it from the text rather than show it twice.
 */
export function underTitle(body: string, title: string): string {
  const opening = /^(?:[ \t]*\r?\n)*# +(.+?)[ \t#]*(?:\r?\n|$)/.exec(body);
  if (opening?.[1]?.trim() !== title) return body;
  return body.slice(opening[0].length).replace(/^(?:[ \t]*\r?\n)+/, '');
}

/** The text before the first heading: the description of a ticket. */
export function preamble(body: string): string {
  const doc = outline(body);
  const first = doc.headings[0];
  return doc.lines
    .slice(0, first ? first.line : doc.lines.length)
    .join('\n')
    .trim();
}

/**
 * Replaces the text before the first heading, the description of a ticket, and keeps every
 * section after it as it is. A code block the new text leaves open is closed first.
 */
export function setPreamble(body: string, text: string): string {
  const doc = outline(body);
  const first = doc.headings[0];
  const tail = first ? doc.lines.slice(first.line).join('\n') : '';
  return joinParts([closeFences(text.trim()), tail]);
}

/** The text under a heading, down to the next heading of the same level, or undefined. */
export function getSection(body: string, title: string): string | undefined {
  const doc = outline(body);
  const span = findSpan(doc, [title]);
  if (!span) return undefined;
  return doc.lines
    .slice(span.heading.line + 1, span.end)
    .join('\n')
    .trim();
}

/**
 * Where a section sits in the body, as character offsets: from the start of its heading line
 * to the start of the next heading of the same or a higher level (or the end of the body).
 * The web app uses it to show the handoff note on its own while the rest of the text keeps
 * its places, so a task box ticked there still ticks the right line.
 */
export function sectionRange(
  body: string,
  title: string,
): { start: number; end: number } | undefined {
  const doc = outline(body);
  const span = findSpan(doc, [title]);
  if (!span) return undefined;
  const offsetOf = (line: number) =>
    doc.lines.slice(0, line).reduce((total, text) => total + text.length + 1, 0);
  return { start: offsetOf(span.heading.line), end: Math.min(body.length, offsetOf(span.end)) };
}

/**
 * Replaces the text under a heading, adding the section when the body has none. An empty
 * `content` removes the section. A new section goes at the end, or just above the section
 * named by `before` when that exists. A code block left open, in the new text or at the end
 * of the body, is closed first so that the section stays readable.
 */
export function setSection(
  body: string,
  title: string,
  content: string,
  options: { before?: string } = {},
): string {
  const doc = outline(body);
  const text = closeFences(content.replace(/^\n+/, '').trimEnd());
  const span = findSpan(doc, [title]);
  if (span) {
    const head = doc.lines.slice(0, span.heading.line).join('\n');
    const tail = doc.lines.slice(span.end).join('\n');
    if (text === '') return joinParts([head, tail]);
    return joinParts([head, doc.lines[span.heading.line] as string, text, tail]);
  }
  if (text === '') return joinParts([body]);
  const anchor = options.before === undefined ? undefined : findSpan(doc, [options.before]);
  if (anchor) {
    const head = doc.lines.slice(0, anchor.heading.line).join('\n');
    const tail = doc.lines.slice(anchor.heading.line).join('\n');
    return joinParts([head, `## ${title}`, text, tail]);
  }
  return joinParts([closeFences(body), `## ${title}`, text]);
}

interface CriterionLine extends Criterion {
  line: number;
}

function criteriaLines(doc: Outline): CriterionLine[] {
  const span = findSpan(doc, CRITERIA_TITLES);
  if (!span) return [];
  const found: CriterionLine[] = [];
  for (let i = span.heading.line + 1; i < span.end; i++) {
    if (doc.fenced[i]) continue;
    const item = ITEM.exec(doc.lines[i] as string);
    if (item) found.push({ line: i, text: (item[4] as string).trim(), done: item[2] !== ' ' });
  }
  return found;
}

/** The checklist under "Acceptance criteria", in order. Empty when the body has none. */
export function parseCriteria(body: string): Criterion[] {
  return criteriaLines(outline(body)).map(({ text, done }) => ({ text, done }));
}

/**
 * Ticks or unticks criteria. `changes` maps a position in the list (0 is the first) to its
 * new state. Returns undefined when a position does not exist, so the caller can say which.
 */
export function setCriteria(
  body: string,
  changes: ReadonlyMap<number, boolean>,
): string | undefined {
  const doc = outline(body);
  const items = criteriaLines(doc);
  for (const [index, done] of changes) {
    const item = items[index];
    if (!item) return undefined;
    doc.lines[item.line] = (doc.lines[item.line] as string).replace(
      ITEM,
      (_all, lead: string, _box: string, close: string, text: string) =>
        `${lead}${done ? 'x' : ' '}${close}${text}`,
    );
  }
  return doc.lines.join('\n');
}

/** Adds unticked criteria to the end of the list, creating the section above "Handoff" when missing. */
export function addCriteria(body: string, texts: readonly string[]): string {
  if (texts.length === 0) return body;
  const doc = outline(body);
  const added = texts.map((text) => `- [ ] ${text.replace(/\s+/g, ' ').trim()}`);
  const items = criteriaLines(doc);
  const last = items.at(-1);
  if (last) {
    doc.lines.splice(last.line + 1, 0, ...added);
    return doc.lines.join('\n');
  }
  const span = findSpan(doc, CRITERIA_TITLES);
  const current = span ? (getSection(body, span.heading.title) as string) : '';
  return setSection(
    body,
    span ? span.heading.title : CRITERIA_TITLE,
    joinParts([closeFences(current), added.join('\n')]),
    { before: HANDOFF_TITLE },
  );
}

/**
 * The `## Original` section for a ticket refined for the first time: who refined it and when,
 * then the title and text as they were, quoted. Quoting keeps the old text's headings and
 * checklist out of the ticket's structure, so its acceptance criteria are the new ones.
 */
export function originalSection(title: string, body: string, by: string, date: string): string {
  const old = setSection(body, HANDOFF_TITLE, '').trim();
  const lines = [
    `**${title.replace(/\s+/g, ' ').trim()}**`,
    ...(old === '' ? [] : ['', ...old.split('\n')]),
  ];
  return [
    `As it was written, before ${by} refined it on ${date}.`,
    '',
    ...lines.map((line) => (line.trim() === '' ? '>' : `> ${line}`)),
  ].join('\n');
}

/**
 * A ticket a person wrote that nobody has refined yet (D-160): no `refined` time, no
 * acceptance criteria, not an epic, and not done.
 */
export function isRaw(ticket: {
  refined?: string;
  type: string;
  status: string;
  body: string;
}): boolean {
  return (
    ticket.refined === undefined &&
    ticket.type !== 'epic' &&
    ticket.status !== 'done' &&
    parseCriteria(ticket.body).length === 0
  );
}
