/**
 * The board's tickets as a file for other tools (D14): JSON, CSV for a spreadsheet, or a
 * Markdown report. Pure: tickets go in, text comes out; `clara export --format` writes it.
 *
 * Ticket text is written by people, agents and strangers alike, so each format makes it inert
 * where it lands. In CSV, a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return
 * is written after a `'`, so a spreadsheet shows it as text instead of running it as a formula
 * (CSV injection). In Markdown, every character that would start markup or HTML is escaped, and
 * an `@name` cannot notify anyone.
 */
import type { Status, Ticket } from '../model/types.js';
import { STATUSES } from '../model/types.js';

export const EXPORT_FORMATS = ['json', 'csv', 'md'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The CSV's columns, in their order, which stays the same from one version to the next. */
export const CSV_COLUMNS = [
  'id',
  'title',
  'status',
  'type',
  'priority',
  'assignee',
  'points',
  'labels',
  'sprint',
  'epic',
  'due',
  'created',
  'updated',
] as const;

/** The tickets as JSON: an array, each ticket with every field it has, as `ticket.list` gives. */
export function ticketsJson(tickets: readonly Ticket[]): string {
  return `${JSON.stringify(tickets, null, 2)}\n`;
}

/** What a spreadsheet would read as the start of a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell (RFC 4180): a cell a spreadsheet would run as a formula gets a `'` first, and a
 * cell holding a comma, a quote or a line break is quoted, with its quotes doubled.
 */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvValue(ticket: Ticket, column: (typeof CSV_COLUMNS)[number]): string {
  switch (column) {
    case 'labels':
      return ticket.labels.join(';');
    case 'points':
      return ticket.points === undefined ? '' : String(ticket.points);
    default:
      return ticket[column] ?? '';
  }
}

/**
 * The tickets as CSV (RFC 4180): a header row, then a row per ticket, in `CSV_COLUMNS` order,
 * each line ending in CRLF. Labels are joined with `;`, and an unset field is an empty cell.
 */
export function ticketsCsv(tickets: readonly Ticket[]): string {
  const rows = [
    CSV_COLUMNS.join(','),
    ...tickets.map((ticket) =>
      CSV_COLUMNS.map((column) => csvCell(csvValue(ticket, column))).join(','),
    ),
  ];
  return `${rows.join('\r\n')}\r\n`;
}

const STATUS_HEADINGS: Record<Status, string> = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'In review',
  done: 'Done',
};

/**
 * The characters that start markup inside a line: emphasis, code, links and images, HTML, and
 * the `|` that ends a table cell. Marks that start a block, such as `#` or `-`, do nothing in a
 * cell, so they are left as written and the file reads as well as the page.
 */
const MARKDOWN_PUNCTUATION = /[\\`*_{}[\]<>|~]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/**
 * Text for one cell of a Markdown table: on one line, every character that could start markup
 * there escaped, `&` as an entity so no other entity forms, and a zero-width space after an `@` that
 * starts a name, so GitHub notifies nobody where the report is pasted.
 */
export function markdownCell(text: string): string {
  return text
    .replace(HIDDEN, ' ')
    .replace(/&/g, '&amp;')
    .replace(/(?<![\w.+-])@(?=[A-Za-z0-9])/g, '@\u200b')
    .replace(MARKDOWN_PUNCTUATION, (mark) => `\\${mark}`);
}

export interface MarkdownReport {
  /** The board's name, for the heading. */
  name: string;
  /** When the report was made, as a timestamp. */
  at: string;
  tickets: readonly Ticket[];
}

/**
 * The tickets as a Markdown report: a heading with the board's name and the time, then a
 * section per status in the board's order, each a table of its tickets in the order given.
 * A status with no tickets is left out.
 */
export function ticketsMarkdown(report: MarkdownReport): string {
  const count = report.tickets.length;
  const lines = [
    `# ${markdownCell(report.name)}: tickets`,
    '',
    `${count} ${count === 1 ? 'ticket' : 'tickets'}, as the board stood at ${report.at}.`,
  ];
  for (const status of STATUSES) {
    const tickets = report.tickets.filter((ticket) => ticket.status === status);
    if (tickets.length === 0) continue;
    lines.push(
      '',
      `## ${STATUS_HEADINGS[status]} (${tickets.length})`,
      '',
      '| Id | Title | Type | Priority | Assignee | Points | Labels |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const ticket of tickets) {
      const cells = [
        ticket.id,
        markdownCell(ticket.title),
        ticket.type,
        ticket.priority,
        markdownCell(ticket.assignee ?? ''),
        ticket.points === undefined ? '' : String(ticket.points),
        ticket.labels.map(markdownCell).join(', '),
      ];
      lines.push(`| ${cells.join(' | ')} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}
