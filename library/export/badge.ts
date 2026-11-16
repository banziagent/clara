/**
 * The board as a badge for a README (D12, D-131): "Sprint 3 | 12 of 20 points". Pure: what
 * the board holds goes in, an SVG comes out. A sprint's name is written by people, agents and
 * strangers alike, so it is cut, stripped of what could disguise it, and escaped. Text is
 * measured with Verdana's widths, as badges are drawn, and each text is held to its measured
 * length, so a viewer without Verdana still fits it in its box.
 */

export type BadgeTone = 'running' | 'done' | 'idle';

export interface Badge {
  label: string;
  value: string;
  /**
   * What the colour says: a sprint under way, a sprint whose work is all done, or neither.
   * Colour carries this and nothing else.
   */
  tone: BadgeTone;
}

/** Background colours, from docs/DESIGN.md's tokens; white text on each passes AA. */
export const BADGE_COLOURS = {
  label: '#52525b',
  running: '#1c5cab',
  done: '#166534',
  idle: '#6b6b74',
} as const;

const LABEL_CHARS = 40;
const HEIGHT = 20;
const PAD = 6;

/** Verdana's advance widths at 11px, for the characters a badge mostly holds. */
const WIDTHS: Record<string, number> = {
  ' ': 3.9,
  '!': 4.3,
  '"': 5.1,
  '#': 9.2,
  '%': 12.0,
  '&': 8.4,
  "'": 3.0,
  '(': 5.0,
  ')': 5.0,
  '*': 7.0,
  '+': 9.2,
  ',': 3.5,
  '-': 5.0,
  '.': 3.5,
  '/': 5.0,
  ':': 5.0,
  ';': 5.0,
  '<': 9.2,
  '=': 9.2,
  '>': 9.2,
  '?': 6.0,
  '@': 11.0,
  '[': 5.0,
  ']': 5.0,
  _: 7.0,
  '|': 5.0,
  a: 6.7,
  b: 6.9,
  c: 5.8,
  d: 6.9,
  e: 6.6,
  f: 3.9,
  g: 6.9,
  h: 7.0,
  i: 3.0,
  j: 3.8,
  k: 6.5,
  l: 3.0,
  m: 10.7,
  n: 7.0,
  o: 6.7,
  p: 6.9,
  q: 6.9,
  r: 4.7,
  s: 5.7,
  t: 4.3,
  u: 7.0,
  v: 6.5,
  w: 9.0,
  x: 6.5,
  y: 6.5,
  z: 5.8,
  A: 7.5,
  B: 7.6,
  C: 7.7,
  D: 8.5,
  E: 7.0,
  F: 6.3,
  G: 8.5,
  H: 8.3,
  I: 4.6,
  J: 5.0,
  K: 7.6,
  L: 6.1,
  M: 9.3,
  N: 8.2,
  O: 8.7,
  P: 6.6,
  Q: 8.7,
  R: 7.7,
  S: 7.5,
  T: 6.8,
  U: 8.1,
  V: 7.5,
  W: 10.9,
  X: 7.5,
  Y: 6.8,
  Z: 7.5,
};
const DIGIT = 7.0;
const OTHER = 7.0;
/** East Asian and other wide characters take about a full em. */
const WIDE = 11.0;
const WIDE_CHAR = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** How wide `text` is in Verdana at 11px. */
export function textWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    if (char >= '0' && char <= '9') width += DIGIT;
    else width += WIDTHS[char] ?? (WIDE_CHAR.test(char) ? WIDE : OTHER);
  }
  return Math.round(width * 10) / 10;
}

/**
 * Text fit for a badge: control characters and the marks that reorder text gone, so what it
 * shows is what it says, spaces collapsed, and cut to a length a badge can hold.
 */
export function badgeText(text: string, limit = LABEL_CHARS): string {
  const clean = text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...clean];
  return chars.length <= limit
    ? clean
    : `${chars
        .slice(0, limit - 1)
        .join('')
        .trimEnd()}…`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export interface SprintCounts {
  tickets: number;
  done: number;
  points: number;
  points_done: number;
}

/** A sprint's badge: its points done of all its points, or its tickets when none has points. */
export function sprintBadge(sprint: { name: string; status: string }, counts: SprintCounts): Badge {
  let value: string;
  if (counts.points > 0) value = `${counts.points_done} of ${plural(counts.points, 'point')}`;
  else if (counts.tickets > 0) value = `${counts.done} of ${plural(counts.tickets, 'ticket')}`;
  else value = 'no tickets yet';
  const allDone = counts.tickets > 0 && counts.done === counts.tickets;
  const tone: BadgeTone = allDone ? 'done' : sprint.status === 'active' ? 'running' : 'idle';
  return { label: badgeText(sprint.name) || 'sprint', value, tone };
}

/** The badge of a board with no sprint running: how many tickets are open. */
export function openBadge(open: number): Badge {
  return { label: 'tickets', value: `${open} open`, tone: 'idle' };
}

/** The badge as a flat SVG, 20 pixels high, that names itself to a screen reader. */
export function badgeSvg(badge: Badge): string {
  const label = badgeText(badge.label);
  const value = badgeText(badge.value);
  const labelText = textWidth(label);
  const valueText = textWidth(value);
  const left = Math.ceil(labelText + PAD * 2);
  const right = Math.ceil(valueText + PAD * 2);
  const width = left + right;
  const said = escapeXml(`${label}: ${value}`);
  const colour = BADGE_COLOURS[badge.tone];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" role="img" aria-label="${said}">`,
    `<title>${said}</title>`,
    `<clipPath id="clara-badge"><rect width="${width}" height="${HEIGHT}" rx="3"/></clipPath>`,
    '<g clip-path="url(#clara-badge)">',
    `<rect width="${left}" height="${HEIGHT}" fill="${BADGE_COLOURS.label}"/>`,
    `<rect x="${left}" width="${right}" height="${HEIGHT}" fill="${colour}"/>`,
    '</g>',
    '<g fill="#ffffff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">',
    `<text x="${left / 2}" y="14" textLength="${labelText}" lengthAdjust="spacingAndGlyphs">${escapeXml(label)}</text>`,
    `<text x="${left + right / 2}" y="14" textLength="${valueText}" lengthAdjust="spacingAndGlyphs">${escapeXml(value)}</text>`,
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}
