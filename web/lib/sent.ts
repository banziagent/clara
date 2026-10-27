/**
 * What a text box keeps once what it held was sent. A send takes a moment, and the box stays
 * open to typing meanwhile; what was typed in that moment is the person's next words, not
 * part of what went, so it is kept.
 */

/**
 * The box's text after `sent` was taken, given what it holds `now`: empty when it holds just
 * what was sent, what was added after it when only that changed, and all of it when what was
 * sent was edited, since then nothing can tell which words already went.
 */
export function afterSend(now: string, sent: string): string {
  if (now === sent) return '';
  if (now.startsWith(sent)) return now.slice(sent.length).replace(/^\s+/, '');
  return now;
}
