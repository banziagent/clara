/**
 * The board in columns, as `clara board` prints it once and `clara board --watch` draws it as
 * it changes. One status after another, each with its tickets in rank order; backlog and done
 * show their first ten. On a terminal the watch fits the window: while the board is too tall,
 * the status showing the most tickets shows one fewer and says how many it left out.
 */
import type { Ticket } from '../library/model/types.js';
import { STATUSES } from '../library/model/types.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import {
  fitSections,
  followBoard,
  type LiveView,
  problemLines,
  runLive,
  type Section,
  type Shown,
  screenLines,
  statusLine,
} from './live.js';
import { colourPriority, colourStatus, type Printer, plural, table } from './print.js';
import type { Context } from './run.js';

/** At most this many tickets of backlog and done are shown on the board. */
export const BOARD_TAIL = 10;

export interface BoardColumn {
  status: Ticket['status'];
  tickets: Ticket[];
}

/** The board's tickets, one column per status, in the order given. */
export function boardColumns(tickets: readonly Ticket[]): BoardColumn[] {
  return STATUSES.map((status) => ({
    status,
    tickets: tickets.filter((ticket) => ticket.status === status),
  }));
}

function boardRows(pr: Printer, tickets: readonly Ticket[], width: number): string[] {
  const p = pr.paint;
  return table(
    tickets.map((ticket) => [
      `  ${p.bold(ticket.id)}`,
      colourPriority(p, ticket.priority),
      ticket.type === 'task' ? ticket.title : `${p.dim(`${ticket.type}:`)} ${ticket.title}`,
      ticket.assignee === undefined
        ? ''
        : ticket.assignee === pr.actor
          ? p.bold(`${ticket.assignee} (you)`)
          : ticket.assignee,
    ]),
    width,
    2,
  );
}

/** Each status as a section: its name and count, then its tickets, laid out for `width`. */
export function boardSections(
  pr: Printer,
  columns: readonly BoardColumn[],
  query: string,
  width: number,
): Section[] {
  const p = pr.paint;
  return columns.map(({ status, tickets }) => ({
    header: `${colourStatus(p, status)} ${p.dim(`(${tickets.length})`)}`,
    size: tickets.length,
    ...((status === 'backlog' || status === 'done') && { cap: BOARD_TAIL }),
    rows: (count) => boardRows(pr, tickets.slice(0, count), width),
    more: (hidden) =>
      p.dim(`  and ${hidden} more: clara list status:${status}${query === '' ? '' : ` ${query}`}`),
  }));
}

/** What `clara board --watch` reads each time. */
export interface BoardState {
  columns: BoardColumn[];
  query: string;
  /** What reading the board warned of, such as a file that does not parse. */
  warnings: string[];
}

/**
 * The board as one screen, or one frame in a pipe when `height` is Infinity: what cannot be
 * read and the warnings, the statuses fitted to what room is left, and the status line.
 */
export function boardScreen(
  pr: Printer,
  shown: Shown<BoardState>,
  width: number,
  height: number,
): string[] {
  const p = pr.paint;
  const { columns, query, warnings } = shown.state;
  const count = columns.reduce((sum, column) => sum + column.tickets.length, 0);
  const head = [
    ...problemLines(p, shown),
    ...warnings.map((warning) => p.yellow(`warning: ${warning}`)),
  ];
  if (head.length > 0) head.push('');
  const status = statusLine(p, shown, [plural(count, 'ticket'), ...(query === '' ? [] : [query])]);
  const body = [
    ...head,
    ...fitSections(boardSections(pr, columns, query, width), height - 1 - head.length),
  ];
  return screenLines(p, body, status, width, height);
}

/** `clara board --watch`: the board, drawn again whenever its files change. */
export async function watchBoard(context: Context, query: string): Promise<number> {
  const list = findOperation('ticket.list') as AnyOperation;
  const view: LiveView<BoardState> = {
    async look() {
      // Warnings are shown in the view: on a terminal, a line on stderr would land in it.
      const result = await context.call<{ tickets: Ticket[] }>(
        list,
        { query: query === '' ? 'sort:rank' : query, archived: false },
        { silent: true },
      );
      return {
        columns: boardColumns(result.value.tickets),
        query,
        warnings: [...new Set(result.warnings)],
      };
    },
    json: (state) => ({
      columns: state.columns.map((column) => ({ ...column, count: column.tickets.length })),
      ...(state.warnings.length > 0 && { warnings: state.warnings }),
    }),
    render: (shown, width, height) => boardScreen(context.printer, shown, width, height),
    follow: (changed) => followBoard(context, changed),
  };
  return runLive(context, view);
}
