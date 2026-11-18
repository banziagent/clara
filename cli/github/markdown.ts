/**
 * Board text on GitHub and in chat (D-133, D15). Ticket titles and doctor findings are written
 * by agents and strangers, so where the Action puts them they are text and nothing else: no
 * markup, no link, no mention that notifies anyone, no line that ends a table row or a
 * workflow command.
 */
import { defuse } from '../../library/conductor/land.js';

/** Markdown's punctuation, each written as itself by a backslash before it. */
const MARKDOWN_PUNCTUATION = /[\\`*_{}[\]()#+\-.!|~:]/g;

/** Line ends and the other characters that start a new line somewhere. */
const LINE_BREAKS = /[\r\n\u2028\u2029\u0085\v\f]+/g;

/** Control characters other than the tab, which nothing here needs. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f]/g;

/** Text on one line, with no character that does not print. */
function oneLine(text: string): string {
  return text.replace(LINE_BREAKS, ' ').replace(CONTROLS, '');
}

/**
 * Text for one line of GitHub Markdown, a table cell included: `@name` and `fixes #12` defused
 * so nobody is notified and no issue closes, then every character Markdown would read as markup
 * escaped, and `<`, `>` and `&` written as entities so no HTML starts.
 */
export function markdownText(text: string): string {
  return defuse(oneLine(text))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(MARKDOWN_PUNCTUATION, (mark) => `\\${mark}`);
}

/**
 * Text as code in a table cell, as for a path: in backticks, with none of its own to end them,
 * and its `|` escaped, which a table reads as the end of a cell even inside code.
 */
export function markdownCode(text: string): string {
  const plain = oneLine(text).replace(/`/g, "'").replace(/\|/g, '\\|');
  return `\`${plain}\``;
}

/**
 * Text for one line of Slack's mrkdwn: Slack reads `<...>` as links and mentions, such as
 * `<!channel>`, and asks for `&`, `<` and `>` as entities. Its emphasis marks are made inert
 * with a zero-width space after each, so `*` and `_` show as written.
 */
export function slackText(text: string): string {
  return oneLine(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[*_~`]/g, (mark) => `${mark}\u200b`);
}

/**
 * Text for one line of Discord's Markdown. Mentions are switched off in the message itself
 * (`allowed_mentions`), so this escapes the markup only.
 */
export function discordText(text: string): string {
  return oneLine(text).replace(/[\\`*_~|>#[\]()-]/g, (mark) => `\\${mark}`);
}

/**
 * Text for a webhook Clara does not know by its address, which may be a chat that reads
 * `@channel`, `@all`, `@here`, `<!channel>` or Google Chat's `<users/all>` as a ping: a
 * zero-width space after each `@` and `<` leaves the words as they read and pings nobody.
 */
export function plainText(text: string): string {
  return oneLine(text)
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[@<]/g, (mark) => `${mark}\u200b`);
}

/**
 * A message for a workflow command such as `::error::`, which GitHub reads to the end of the
 * line: `%`, carriage returns and line feeds are written the way the runner reads them back.
 */
export function commandData(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** A value of a workflow command's property, such as `file=`, which also ends at `:` or `,`. */
export function commandProperty(text: string): string {
  return commandData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
}
