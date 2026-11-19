/**
 * The live terminal views (D4): `clara board --watch` and `clara top`. Each is a view that
 * says how to read what it shows, when to read it again and how to draw it; this file runs it.
 *
 * On a terminal the view is drawn over the whole window, in the alternate screen, and drawn
 * again when what it shows changes or the window is resized; q or Ctrl-C ends it and the
 * terminal is put back as it was (`terminal.ts`). Anywhere else, as in a pipe or a log, each
 * change prints a whole new frame below the last one, or with --json one JSON object per line,
 * so nothing written relies on a terminal to read.
 *
 * Drawing is a pure function of what was read and the size of the window, so a test can hold
 * every frame to exact lines.
 */
import { isClaraError } from '../library/errors.js';
import { forTerminal, jsonForTerminal, type Paint, truncate } from './colour.js';
import type { Context } from './run.js';
import { isQuit, isTerminal, openScreen, type Screen, type TerminalInput } from './terminal.js';

/** How long to wait after a change before reading, so one commit of many files reads once. */
export const SETTLE_MS = 100;
/** How long the loop waits for anything when the view asks to be read only on a change. */
const IDLE_MS = 60_000;

/** A part of a view: a heading, then rows, as many as there is room for. */
export interface Section {
  header: string;
  /** How many rows it has. */
  size: number;
  /** The most rows it shows, however much room there is. */
  cap?: number;
  /** The first `count` rows, as lines: a table is laid out for the rows it shows. */
  rows(count: number): string[];
  /** The line said in place of the rows left out. */
  more(hidden: number): string;
}

/**
 * The sections as lines, a blank line between two, in no more than `height` lines when they
 * can be. While they are too tall, the section showing the most rows gives one up, a capped
 * one first on a tie, then the later one, and says how many it left out. Headings are never
 * left out here: when they alone are too tall, `screenLines` cuts the end.
 */
export function fitSections(sections: readonly Section[], height: number): string[] {
  const shown = sections.map((section) => Math.min(section.size, section.cap ?? section.size));
  const tall = (): number =>
    sections.reduce(
      (sum, section, index) =>
        sum + 1 + (shown[index] as number) + ((shown[index] as number) < section.size ? 1 : 0),
      Math.max(0, sections.length - 1),
    );
  while (tall() > height) {
    let pick = -1;
    for (let index = 0; index < sections.length; index += 1) {
      const count = shown[index] as number;
      if (count === 0) continue;
      const best = pick === -1 ? -1 : (shown[pick] as number);
      const capped = (sections[index] as Section).cap !== undefined;
      const pickCapped = pick !== -1 && (sections[pick] as Section).cap !== undefined;
      if (count > best || (count === best && (capped || !pickCapped))) pick = index;
    }
    if (pick === -1) break;
    shown[pick] = (shown[pick] as number) - 1;
  }
  const lines: string[] = [];
  sections.forEach((section, index) => {
    if (index > 0) lines.push('');
    const count = shown[index] as number;
    lines.push(section.header);
    if (count > 0) lines.push(...section.rows(count));
    if (count < section.size) lines.push(section.more(section.size - count));
  });
  return lines;
}

/**
 * A whole screen: the body cut to fit above the status line, which is always the last line,
 * and every line cut to the width. When the body is cut, its last line says how much is left
 * out. With an infinite height, for a frame printed in a pipe, nothing is cut: a pipe has no
 * window to fit, and `clara board` prints its lines whole too.
 */
export function screenLines(
  paint: Paint,
  body: readonly string[],
  status: string,
  width: number,
  height: number,
): string[] {
  if (!Number.isFinite(height)) return [...body, status];
  const cut = (line: string): string => truncate(line, width);
  if (height <= 1) return height === 1 ? [cut(status)] : [];
  const room = height - 1;
  if (body.length <= room) return [...body.map(cut), cut(status)];
  const kept = body.slice(0, room - 1);
  const hidden = body.length - kept.length;
  return [
    ...kept.map(cut),
    cut(
      paint.dim(`… ${hidden} more ${hidden === 1 ? 'line' : 'lines'}; a taller window shows them`),
    ),
    cut(status),
  ];
}

/** What a live view draws: what it read last, and when it changed. */
export interface Shown<S> {
  state: S;
  /** When what it shows last changed, or when it was first read. */
  changed: Date;
  /** Whether it has changed since it was first read. */
  moved: boolean;
  /** Now, for how long a run has gone on. */
  now: Date;
  /** Why it could not be read again, while that lasts. What it read last is still shown. */
  problem?: { message: string; hint: string };
  /** Whether q quits: on a terminal that sends keys. */
  keys: boolean;
}

export interface LiveView<S> {
  /** Reads what the view shows. A ClaraError is shown, and reading goes on; anything else ends it. */
  look(): Promise<S>;
  /** What the view shows, as JSON: a line of --json output, and what counts as a change. */
  json(state: S): unknown;
  /** The view's lines, fitted to the size given; `height` is Infinity for a frame in a pipe. */
  render(shown: Shown<S>, width: number, height: number): string[];
  /** Calls `changed` when what the view shows may have changed. Returns "stop". */
  follow(changed: () => void): () => void;
  /** Read again this often as well, and draw again with the new time. */
  everyMs?: number;
}

/** The time of a change, as a status line says it: `14:03:12 UTC`. */
export function clockTime(at: Date): string {
  return `${at.toISOString().slice(11, 19)} UTC`;
}

/** The status line: when the view last changed, what else the view says, and how to quit. */
export function statusLine(paint: Paint, shown: Shown<unknown>, extra: readonly string[]): string {
  const parts = [
    `${shown.moved ? 'Changed at' : 'Read at'} ${clockTime(shown.changed)}`,
    ...extra,
    shown.keys ? 'q quits' : 'Ctrl-C stops',
  ];
  return paint.dim(parts.join(' · '));
}

/** The line a view shows while it cannot be read. */
export function problemLines(paint: Paint, shown: Shown<unknown>): string[] {
  if (shown.problem === undefined) return [];
  return [paint.red(`Cannot read it now: ${shown.problem.message}`), paint.dim(shown.problem.hint)];
}

/** Something to wait on: a poke, the stop, or the time running out. */
function waker() {
  let poked = false;
  let wake: (() => void) | undefined;
  return {
    poke() {
      poked = true;
      wake?.();
    },
    /** Resolves with whether it was poked. The timer holds the process open while it waits. */
    wait(ms: number, stop: AbortSignal): Promise<boolean> {
      if (poked || stop.aborted) {
        const was = poked;
        poked = false;
        return Promise.resolve(was);
      }
      return new Promise((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          stop.removeEventListener('abort', done);
          wake = undefined;
          const was = poked;
          poked = false;
          resolve(was);
        };
        const timer = setTimeout(done, ms);
        wake = done;
        stop.addEventListener('abort', done, { once: true });
      });
    },
  };
}

export interface LiveOptions {
  /** Ends the view, as q does; for a caller that runs it in-process. */
  stop?: AbortSignal;
}

/**
 * Runs a view until it is stopped: q or Ctrl-C on a terminal, the person's Ctrl-C or SIGTERM
 * through `io.until` anywhere, or `options.stop`. The first read happens before anything is
 * drawn, so a view that cannot be read at all fails as any command does.
 */
export async function runLive<S>(
  context: Context,
  view: LiveView<S>,
  options: LiveOptions = {},
): Promise<number> {
  const clock = context.session().env.clock;
  const io = context.io;
  const json = context.globals.json;
  const keyOf = (state: S): string => JSON.stringify(view.json(state));

  let state = await view.look();
  let key = keyOf(state);
  const first = clock.now();
  const shown: Shown<S> = { state, changed: first, moved: false, now: first, keys: false };

  const stop = new AbortController();
  const end = (): void => stop.abort();
  if (options.stop?.aborted === true) end();
  options.stop?.addEventListener('abort', end, { once: true });
  void io.until?.().then(end);

  // A terminal is drawn on only when it is one, and the view is not printing JSON.
  const streams = !json && io.isTTY ? io.streams?.() : undefined;
  const output = streams !== undefined && isTerminal(streams.stdout) ? streams.stdout : undefined;
  let screen: Screen | undefined;
  const draw = (): void => {
    if (screen !== undefined) screen.draw(view.render(shown, screen.columns, screen.rows));
  };

  let printed = false;
  let lastPrinted = '';
  /** In a pipe: a new frame, but only when what it shows changed. */
  const print = (): void => {
    const now = shown.problem === undefined ? key : `problem:${shown.problem.message}`;
    if (printed && now === lastPrinted) return;
    lastPrinted = now;
    if (json) {
      const value =
        shown.problem === undefined
          ? { at: shown.now.toISOString(), ...(view.json(state) as object) }
          : { at: shown.now.toISOString(), error: shown.problem };
      io.stdout(jsonForTerminal(`${JSON.stringify(value)}\n`));
    } else {
      const lines = view.render(shown, context.printer.columns, Number.POSITIVE_INFINITY);
      io.stdout(forTerminal(`${printed ? '\n' : ''}${lines.join('\n')}\n`));
    }
    printed = true;
  };
  const show = (): void => (screen !== undefined ? draw() : print());

  const wake = waker();
  let settle: ReturnType<typeof setTimeout> | undefined;
  let unfollow: (() => void) | undefined;
  try {
    if (output !== undefined) {
      const input =
        streams?.interactive === true ? (streams.stdin as unknown as TerminalInput) : undefined;
      screen = openScreen(input, output, {
        key: (pressed) => {
          if (isQuit(pressed)) end();
        },
        resize: draw,
      });
      shown.keys = input !== undefined;
    }
    show();
    unfollow = view.follow(() => {
      clearTimeout(settle);
      settle = setTimeout(() => wake.poke(), SETTLE_MS);
    });
    while (!stop.signal.aborted) {
      const poked = await wake.wait(view.everyMs ?? IDLE_MS, stop.signal);
      if (stop.signal.aborted) break;
      if (!poked && view.everyMs === undefined) continue;
      try {
        state = await view.look();
        shown.state = state;
        shown.problem = undefined;
      } catch (error) {
        if (!isClaraError(error)) throw error;
        shown.problem = { message: error.message, hint: error.hint ?? '' };
      }
      shown.now = clock.now();
      const next = keyOf(state);
      if (next !== key) {
        key = next;
        shown.changed = shown.now;
        shown.moved = true;
      }
      show();
    }
  } finally {
    unfollow?.();
    clearTimeout(settle);
    options.stop?.removeEventListener('abort', end);
    screen?.close();
  }
  return 0;
}

/**
 * Follows the board's storage: its watcher when it has one, else a look at its version every
 * second. Run records live in `.local`, which the watcher leaves out, so `clara top` also reads
 * again every second.
 */
export function followBoard(context: Context, changed: () => void): () => void {
  const storage = context.session().storage;
  if (storage.watch !== undefined) return storage.watch(() => changed());
  let seen: string | undefined;
  const timer = setInterval(async () => {
    const version = await storage.version().catch(() => undefined);
    if (version !== seen) {
      if (seen !== undefined) changed();
      seen = version;
    }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
