/**
 * How the work itself went, read from the log (D11, D-165): how often finished work was sent
 * back, how long done tickets spent in each status, how long each estimate took in fact, how
 * far each closed sprint's scope moved and what it handed back, and how the chats on each
 * model and effort did. Like the flow report it counts events and guesses nothing.
 *
 * A chat's model and effort are what its `chat_started` event names. A ticket done in the
 * window counts for the model and effort of the last chat started on it before it was done;
 * a ticket no chat worked on counts for none. A chat reports time, not money: Claude Code does
 * not tell anyone what an interactive chat cost. It does write down the tokens each message
 * used, which `chat_ended` carries, as `run_finished` carries a headless run's (D-176); the
 * report adds them up and estimates nothing.
 */
import { replayer } from '../log/replay.js';
import { type ChatTokens, chatTokensSchema, sumTokens, type TokenCount } from '../model/session.js';
import type { Event, Sprint, Status } from '../model/types.js';
import { DAY, MAX_FLOW_DAYS, percentile, type Spread, spread, startOfDay, weekOf } from './flow.js';
import { doneAt, startedAt, type TicketHistory, timeIn } from './history.js';

/** The statuses a done ticket passed through on its way, in the board's order. */
export const WAY = [
  'todo',
  'in_progress',
  'blocked',
  'in_review',
] as const satisfies readonly Status[];

/** How many closed sprints the report goes back over. */
export const SPRINTS_SHOWN = 6;

const HOUR = 60 * 60 * 1000;
const hundredth = (value: number) => Math.round(value * 100) / 100;

export interface Rework {
  /** Tickets done in the window. */
  done: number;
  /** Of those, the ones sent back at least once, and how many times work was sent back. */
  sent_back: number;
  rounds: number;
  /** `sent_back / done`, to two decimals; none when nothing was done. */
  rate: number | null;
}

export interface EstimateRow {
  points: number;
  /** From the first move to in progress, blocked or review, to done, in hours. */
  cycle_time: Spread;
}

export interface SprintScope {
  sprint: string;
  name: string;
  /** Points in the sprint when it started, and when it closed. */
  committed: number;
  at_close: number;
  /** Points done, and the unfinished tickets it handed back. */
  done: number;
  returned: number;
}

export interface ChatRow {
  model: string | null;
  effort: string | null;
  /** Chats started in the window. */
  chats: number;
  /** Tickets done in the window that this model and effort worked on last. */
  done: number;
  /** Of those, the ones judged, and the ones approved the first time they were judged. */
  judged: number;
  first_pass: number;
  first_pass_rate: number | null;
  /** Hours each done ticket's chats were open, all together. */
  hours: Spread;
}

/** Tokens of every kind, all together, on one model, as the chats and runs reported them. */
export interface TokenRow extends TokenCount {
  /** The model as the transcript names it, or the run: an agent's other than Claude's after it. */
  model: string;
  /** Chats that ended, and runs that finished, in the window, having used it. */
  chats: number;
  runs: number;
  total: number;
}

export interface TokenWeek {
  /** The Monday the week starts on. */
  week: string;
  /** Each model's tokens that week, by the name the rows use. */
  models: Record<string, number>;
  total: number;
}

export interface TokenReport {
  /** Of the tickets done in the window that reported any, the tokens each used in all. */
  per_ticket: { count: number; p50: number | null; p85: number | null; p95: number | null };
  /** Each week of the window, oldest first, by when the chat ended or the run finished. */
  weeks: TokenWeek[];
  /** Each model, most tokens first. */
  models: TokenRow[];
}

export interface WorkReport {
  from: string;
  to: string;
  days: number;
  rework: Rework;
  /** For each status on the way, the hours the tickets done in the window spent in it. */
  status_time: Record<(typeof WAY)[number], Spread>;
  estimates: EstimateRow[];
  sprints: SprintScope[];
  chats: ChatRow[];
  /**
   * For each ticket done in the window, the hours it waited for a person: in review, blocked,
   * and its chats waiting for the person's next prompt.
   */
  waiting: Spread;
  tokens: TokenReport;
}

export interface WorkOptions {
  histories: ReadonlyMap<string, TicketHistory>;
  events: readonly Event[];
  sprints: readonly Sprint[];
  days: number;
  now: Date;
}

interface TicketWork {
  /** The verdicts on the ticket, oldest first. */
  verdicts: string[];
  /** Each chat started on it, oldest first, with its time. */
  chats: { time: number; model: string | null; effort: string | null }[];
  /** Seconds its chats were open, and waited for the person, all together. */
  open: number;
  waited: number;
  /** Tokens its chats and runs reported, all together. */
  tokens: number;
}

/** A chat's tokens as `chat_ended` carries them, or none when they do not read as tokens. */
function chatTokensOf(value: unknown): ChatTokens {
  const read = chatTokensSchema.safeParse(value);
  return read.success ? read.data : {};
}

/** A run's tokens as `run_finished` carries them: it reports what it read and wrote. */
function runTokensOf(value: unknown): TokenCount | undefined {
  const tokens = value as { input?: unknown; output?: unknown } | null | undefined;
  const count = (each: unknown) =>
    typeof each === 'number' && Number.isInteger(each) && each > 0 ? each : 0;
  if (tokens === null || typeof tokens !== 'object') return undefined;
  const read = {
    input: count(tokens.input),
    output: count(tokens.output),
    cache_read: 0,
    cache_write: 0,
  };
  return sumTokens(read) === 0 ? undefined : read;
}

/** A headless run's model as the rows name it: Claude's as it is, another agent's after it. */
function runModelWord(agent: string | null, model: string | null): string {
  const name = agent?.replace(/^agent:/u, '') ?? null;
  if (name === null || name === 'claude') return model ?? 'claude';
  return model === null ? name : `${name} ${model}`;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * A chat's model as the report names it: Claude Code's model as it is, and another agent's
 * after the agent's name, or the agent's name alone on its default model (D-169).
 */
function chatModelWord(agent: string | null, model: string | null): string | null {
  if (agent === null) return model;
  return model === null ? agent : `${agent} ${model}`;
}

/** Spreads of hours, to one decimal: work done in chats moves in hours, not days. */
function hours(durations: readonly number[]): Spread {
  // `spread` reports days; a day's worth of milliseconds for each hour reads it in hours.
  return spread(durations.map((ms) => ms * (DAY / HOUR)));
}

function workByTicket(events: readonly Event[]): Map<string, TicketWork> {
  const work = new Map<string, TicketWork>();
  const of = (id: string) => {
    let found = work.get(id);
    if (found === undefined) {
      found = { verdicts: [], chats: [], open: 0, waited: 0, tokens: 0 };
      work.set(id, found);
    }
    return found;
  };
  for (const event of events) {
    if (event.ticket === undefined) continue;
    switch (event.kind) {
      case 'approved':
      case 'changes_requested':
      case 'rejected':
        of(event.ticket).verdicts.push(event.kind);
        break;
      case 'chat_started':
        of(event.ticket).chats.push({
          time: Date.parse(event.ts),
          model: chatModelWord(text(event.data?.agent), text(event.data?.model)),
          effort: text(event.data?.effort),
        });
        break;
      case 'chat_ended': {
        const seconds = event.data?.duration_s;
        if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
          of(event.ticket).open += seconds;
        }
        const waited = event.data?.waited_s;
        if (typeof waited === 'number' && Number.isFinite(waited) && waited > 0) {
          of(event.ticket).waited += waited;
        }
        for (const count of Object.values(chatTokensOf(event.data?.tokens))) {
          of(event.ticket).tokens += sumTokens(count);
        }
        break;
      }
      case 'run_finished': {
        const count = runTokensOf(event.data?.tokens);
        if (count !== undefined) of(event.ticket).tokens += sumTokens(count);
        break;
      }
    }
  }
  return work;
}

/** The tokens the chats and runs that ended in the window reported, by week and by model. */
function tokenReport(
  events: readonly Event[],
  first: number,
  now: number,
  perTicket: number[],
): TokenReport {
  const runs = new Map<string, string>();
  const rows = new Map<string, TokenRow>();
  const weeks = new Map<string, TokenWeek>();
  for (let day = first; day <= now; day += 7 * DAY) {
    const week = weekOf(day);
    weeks.set(week, { week, models: {}, total: 0 });
  }
  const weekAt = (time: number) => {
    const week = weekOf(time);
    let found = weeks.get(week);
    if (found === undefined) {
      found = { week, models: {}, total: 0 };
      weeks.set(week, found);
    }
    return found;
  };
  const add = (model: string, count: TokenCount, time: number, by: 'chats' | 'runs') => {
    const row =
      rows.get(model) ??
      ({
        model,
        chats: 0,
        runs: 0,
        input: 0,
        output: 0,
        cache_read: 0,
        cache_write: 0,
        total: 0,
      } satisfies TokenRow);
    row[by] += 1;
    row.input += count.input;
    row.output += count.output;
    row.cache_read += count.cache_read;
    row.cache_write += count.cache_write;
    const total = sumTokens(count);
    row.total += total;
    rows.set(model, row);
    const week = weekAt(time);
    week.models[model] = (week.models[model] ?? 0) + total;
    week.total += total;
  };
  for (const event of events) {
    if (event.kind === 'run_started' && typeof event.data?.run === 'string') {
      runs.set(event.data.run, runModelWord(text(event.data.agent), text(event.data.model)));
      continue;
    }
    const time = Date.parse(event.ts);
    if (!(time >= first && time <= now)) continue;
    if (event.kind === 'chat_ended') {
      for (const [model, count] of Object.entries(chatTokensOf(event.data?.tokens))) {
        if (sumTokens(count) > 0) add(model, count, time, 'chats');
      }
    } else if (event.kind === 'run_finished') {
      const count = runTokensOf(event.data?.tokens);
      const run = event.data?.run;
      if (count === undefined) continue;
      const started = typeof run === 'string' ? runs.get(run) : undefined;
      add(started ?? runModelWord(text(event.data?.agent), null), count, time, 'runs');
    }
  }
  const sorted = [...perTicket].sort((a, b) => a - b);
  return {
    per_ticket: {
      count: sorted.length,
      p50: percentile(sorted, 50),
      p85: percentile(sorted, 85),
      p95: percentile(sorted, 95),
    },
    weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)),
    models: [...rows.values()].sort((a, b) => b.total - a.total || a.model.localeCompare(b.model)),
  };
}

function sprintScopes(sprints: readonly Sprint[], events: readonly Event[]): SprintScope[] {
  const closed = sprints
    .filter((sprint) => sprint.status === 'closed' && sprint.closed !== undefined)
    .sort((a, b) => (a.closed as string).localeCompare(b.closed as string))
    .slice(-SPRINTS_SHOWN);
  const board = replayer(events);
  return closed.map((sprint) => {
    // Just before it closed, before the unfinished work left it.
    const tickets = board.at(Date.parse(sprint.closed as string) - 1);
    let atClose = 0;
    for (const ticket of tickets.values()) {
      if (ticket.sprint !== sprint.id) continue;
      if (ticket.archived && ticket.status !== 'done') continue;
      atClose += ticket.points ?? 0;
    }
    return {
      sprint: sprint.id,
      name: sprint.name,
      committed: sprint.commitment?.points ?? 0,
      at_close: atClose,
      done: sprint.result?.points ?? 0,
      returned: sprint.result?.returned.length ?? 0,
    };
  });
}

export function workReport(options: WorkOptions): WorkReport {
  const now = options.now.getTime();
  const days = Math.min(Math.max(1, Math.floor(options.days)), MAX_FLOW_DAYS);
  const first = startOfDay(now) - (days - 1) * DAY;
  const work = workByTicket(options.events);
  const finished = [...options.histories.values()].filter((history) => {
    const at = doneAt(history);
    return at !== undefined && at >= first && at <= now;
  });

  let sentBack = 0;
  let rounds = 0;
  const inStatus = new Map<Status, number[]>(WAY.map((status) => [status, []]));
  const byPoints = new Map<number, number[]>();
  const waiting: number[] = [];
  const perTicket: number[] = [];
  const rows = new Map<string, ChatRow & { open: number[] }>();
  const rowOf = (model: string | null, effort: string | null) => {
    const key = `${model ?? ''}\u0000${effort ?? ''}`;
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        model,
        effort,
        chats: 0,
        done: 0,
        judged: 0,
        first_pass: 0,
        first_pass_rate: null,
        hours: spread([]),
        open: [],
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const history of finished) {
    const at = doneAt(history) as number;
    const ticket = work.get(history.id);
    const back = ticket?.verdicts.filter((verdict) => verdict === 'changes_requested').length ?? 0;
    if (back > 0) sentBack += 1;
    rounds += back;
    for (const status of WAY) {
      // A ticket that never passed through a status says nothing about how long it holds work.
      if (history.stretches.some((stretch) => stretch.status === status)) {
        (inStatus.get(status) as number[]).push(timeIn(history, status, now));
      }
    }
    waiting.push(
      timeIn(history, 'in_review', now) +
        timeIn(history, 'blocked', now) +
        (ticket?.waited ?? 0) * 1000,
    );
    if (ticket !== undefined && ticket.tokens > 0) perTicket.push(ticket.tokens);
    const started = startedAt(history);
    if (history.points !== undefined && started !== undefined && started <= at) {
      const list = byPoints.get(history.points) ?? [];
      list.push(at - started);
      byPoints.set(history.points, list);
    }
    const last = ticket?.chats.filter((chat) => chat.time <= at).at(-1);
    if (last !== undefined && ticket !== undefined) {
      const row = rowOf(last.model, last.effort);
      row.done += 1;
      const verdict = ticket.verdicts[0];
      if (verdict !== undefined) {
        row.judged += 1;
        if (verdict === 'approved') row.first_pass += 1;
      }
      row.open.push(ticket.open * 1000);
    }
  }
  for (const ticket of work.values()) {
    for (const chat of ticket.chats) {
      if (chat.time >= first && chat.time <= now) rowOf(chat.model, chat.effort).chats += 1;
    }
  }

  const status_time = Object.fromEntries(
    WAY.map((status) => [status, hours(inStatus.get(status) as number[])]),
  ) as WorkReport['status_time'];
  return {
    from: new Date(first).toISOString().slice(0, 10),
    to: new Date(now).toISOString().slice(0, 10),
    days,
    rework: {
      done: finished.length,
      sent_back: sentBack,
      rounds,
      rate: finished.length === 0 ? null : hundredth(sentBack / finished.length),
    },
    status_time,
    estimates: [...byPoints.entries()]
      .sort(([a], [b]) => a - b)
      .map(([points, durations]) => ({ points, cycle_time: hours(durations) })),
    sprints: sprintScopes(options.sprints, options.events),
    chats: [...rows.values()]
      .map(({ open, ...row }) => ({
        ...row,
        first_pass_rate: row.judged === 0 ? null : hundredth(row.first_pass / row.judged),
        hours: hours(open),
      }))
      .sort(
        (a, b) =>
          b.done - a.done ||
          b.chats - a.chats ||
          (a.model ?? '').localeCompare(b.model ?? '') ||
          (a.effort ?? '').localeCompare(b.effort ?? ''),
      ),
    waiting: hours(waiting),
    tokens: tokenReport(options.events, first, now, perTicket),
  };
}
