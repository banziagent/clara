/**
 * The graph view's facts (SPEC D7, "Graph"), apart from the page so every one is tested without
 * a browser: which work the graph shows, what each ticket on it is doing, and the line above it
 * that says how far the work has got. During `clara work` this is the flight deck: a ticket an
 * agent is working on says so, with its time and spend, as the runs come in.
 */
import type { Forecast } from '../../../library/insights/forecast.js';
import type { Card, Run, Runs, Sprint } from '../../client/types.js';
import { plural } from '../../lib/format.js';
import { dollars } from '../../lib/runs.js';
import { shownSprint, sprintsInOrder } from '../sprint/facts.js';
import { type Layout, layout, type Slot } from './layout.js';

/** The work the graph is drawn for: a sprint's tickets, or an epic's. */
export type Scope =
  | { kind: 'sprint'; id: string; name: string; sprint: Sprint }
  | { kind: 'epic'; id: string; name: string };

/** The work a link asks for, `?sprint=S3` or `?epic=CLA-4`, else the sprint the board is on. */
export function scopeOf(
  params: Readonly<Record<string, string>>,
  cards: readonly Card[],
  sprints: readonly Sprint[],
): Scope | undefined {
  if (params.epic !== undefined) {
    const epic = cards.find((card) => card.id === params.epic && card.type === 'epic');
    return epic === undefined ? undefined : { kind: 'epic', id: epic.id, name: epic.title };
  }
  const sprint = shownSprint(sprints, params.sprint);
  if (sprint !== undefined) return { kind: 'sprint', id: sprint.id, name: sprint.name, sprint };
  if (params.sprint !== undefined) return undefined;
  // No sprint at all: the first epic with work in it, as the board ranks them.
  const epic = cards.find(
    (card) => card.type === 'epic' && cards.some((other) => other.epic === card.id),
  );
  return epic === undefined ? undefined : { kind: 'epic', id: epic.id, name: epic.title };
}

export interface ScopeChoice {
  /** `sprint=S3` or `epic=CLA-4`, as the address says it. */
  key: 'sprint' | 'epic';
  id: string;
  label: string;
}

/** What the picker offers: the sprints in the board's order, then the epics with work. */
export function scopeChoices(cards: readonly Card[], sprints: readonly Sprint[]): ScopeChoice[] {
  return [
    ...sprintsInOrder(sprints).map((sprint) => ({
      key: 'sprint' as const,
      id: sprint.id,
      label: `${sprint.id} ${sprint.name}`,
    })),
    ...cards
      .filter((card) => card.type === 'epic' && cards.some((other) => other.epic === card.id))
      .map((card) => ({ key: 'epic' as const, id: card.id, label: `${card.id} ${card.title}` })),
  ];
}

/** What a ticket on the graph is doing, from the work done to the work not yet possible. */
export type NodeState = 'done' | 'review' | 'progress' | 'blocked' | 'ready' | 'waiting' | 'later';

export interface GraphNode {
  card: Card;
  state: NodeState;
  /** "Done", "Waiting for 2", "Ready": what the ticket's place on the graph means. */
  word: string;
  /** A ticket outside the work that something in it waits for. */
  outside: boolean;
  /** The agent working on it now, with how long and what it has spent. */
  run?: Run;
}

/** The work as a graph: its tickets and what they wait for outside it, laid out. */
export interface Graph {
  nodes: Map<string, GraphNode>;
  layout: Layout;
}

function stateOf(card: Card): NodeState {
  if (card.status === 'done') return 'done';
  if (card.status === 'in_review') return 'review';
  if (card.status === 'in_progress') return 'progress';
  if (card.status === 'blocked') return 'blocked';
  if (card.waiting_for.length > 0) return 'waiting';
  return card.status === 'backlog' ? 'later' : 'ready';
}

/** The words for a state, as a node says it. */
export function stateWord(card: Card, state: NodeState): string {
  switch (state) {
    case 'done':
      return 'Done';
    case 'review':
      return 'In review';
    case 'progress':
      return 'In progress';
    case 'blocked':
      return 'Blocked';
    case 'waiting':
      return `Waiting for ${card.waiting_for.length === 1 ? card.waiting_for[0] : plural(card.waiting_for.length, 'ticket')}`;
    case 'later':
      return 'In the backlog';
    case 'ready':
      return 'Ready';
  }
}

/** The tickets of the work: the sprint's or the epic's, without epics, in the board's order. */
export function scopeCards(scope: Scope, cards: readonly Card[]): Card[] {
  return cards.filter(
    (card) =>
      card.type !== 'epic' && (scope.kind === 'sprint' ? card.sprint : card.epic) === scope.id,
  );
}

/** The runs going now, by ticket; the newest when a ticket has two. */
export function goingRuns(runs: Runs | undefined): Map<string, Run> {
  const going = new Map<string, Run>();
  for (const run of runs?.runs ?? []) {
    if (run.state === 'finished') continue;
    const before = going.get(run.ticket);
    if (before === undefined || before.started < run.started) going.set(run.ticket, run);
  }
  return going;
}

/**
 * The graph of the work: each of its tickets, and each ticket outside it that one of them
 * waits for, drawn first so it sits at the top of the first column.
 */
export function graphOf(scope: Scope, cards: readonly Card[], runs: Runs | undefined): Graph {
  const mine = scopeCards(scope, cards);
  const inScope = new Set(mine.map((card) => card.id));
  const byId = new Map(cards.map((card) => [card.id, card]));
  const outsideIds = [
    ...new Set(mine.flatMap((card) => card.depends_on).filter((id) => !inScope.has(id))),
  ];
  // A dependency whose file is gone has no card: `clara doctor` names it, the graph leaves it out.
  const outside = outsideIds
    .map((id) => byId.get(id))
    .filter((card): card is Card => card !== undefined);
  const going = goingRuns(runs);
  const nodes = new Map<string, GraphNode>();
  for (const card of [...outside, ...mine]) {
    const state = stateOf(card);
    const run = going.get(card.id);
    nodes.set(card.id, {
      card,
      state,
      word: stateWord(card, state),
      outside: !inScope.has(card.id),
      ...(run !== undefined && { run }),
    });
  }
  const ids = [...nodes.keys()];
  return {
    nodes,
    // What a ticket outside waits for is its own work's business, not this graph's.
    layout: layout(ids, (id) => (inScope.has(id) ? (byId.get(id)?.depends_on ?? []) : [])),
  };
}

/** What a run going on a ticket has done so far: "claude, 4 min, $0.32". */
export function runLine(run: Run, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(run.started)) / 60_000));
  const took = minutes < 1 ? 'under a minute' : plural(minutes, 'min', 'min');
  return `${run.agent}, ${took}, ${dollars(run.usage.cost_usd)}`;
}

/** How far the work has got, for the line above the graph. */
export interface Progress {
  done: number;
  tickets: number;
  pointsDone: number;
  points: number;
  /** Agents working on the work now, and what those runs have spent so far. */
  going: number;
  spent: number;
}

export function progressOf(graph: Graph): Progress {
  const progress: Progress = { done: 0, tickets: 0, pointsDone: 0, points: 0, going: 0, spent: 0 };
  for (const node of graph.nodes.values()) {
    if (node.outside) continue;
    progress.tickets += 1;
    progress.points += node.card.points ?? 0;
    if (node.state === 'done') {
      progress.done += 1;
      progress.pointsDone += node.card.points ?? 0;
    }
    if (node.run !== undefined) {
      progress.going += 1;
      progress.spent += node.run.usage.cost_usd;
    }
  }
  return progress;
}

/** "5 of 12 done, 13 of 30 points": points once any ticket of the work has them. */
export function progressWords(progress: Progress): string {
  const tickets = `${progress.done} of ${plural(progress.tickets, 'ticket')} done`;
  return progress.points > 0
    ? `${tickets}, ${progress.pointsDone} of ${progress.points} points`
    : tickets;
}

/** "2 agents working, $0.64 so far", or nothing when none is. */
export function goingWords(progress: Progress): string | undefined {
  if (progress.going === 0) return undefined;
  const who = progress.going === 1 ? 'An agent working' : `${progress.going} agents working`;
  return `${who}, ${dollars(progress.spent)} so far`;
}

/** What the forecast line above the graph asks `insights.forecast`, for the work shown. */
export function forecastInput(
  scope: Pick<Scope, 'kind' | 'id'>,
): { sprint: string } | { query: string } {
  return scope.kind === 'sprint' ? { sprint: scope.id } : { query: `epic:${scope.id}` };
}

/**
 * The forecast's part of the flight deck: the day four in five simulated futures had finished
 * by, and for a sprint with an end, the chance of finishing by it. A sentence instead when
 * there is no pace to forecast from, and nothing once the work is done.
 */
export type Outlook = { date: string; by?: number } | { none: string } | undefined;

export function outlookOf(forecast: Forecast): Outlook {
  if (forecast.remaining === 0) return undefined;
  if ('cannot' in forecast) {
    return {
      none: `No forecast: no ticket was done in the last ${plural(forecast.history_days, 'day')}.`,
    };
  }
  if (forecast.p80.date === null) return { none: 'Not likely done within ten years at this pace.' };
  return {
    date: forecast.p80.date,
    ...(forecast.by !== undefined && { by: Math.round(forecast.by.chance * 100) }),
  };
}

/** The loops a hand edit left, as `clara doctor` would say them: "CLA-3 waits for CLA-5". */
export function loopWords(graph: Graph): string[] {
  return graph.layout.loops.map((edge) => `${edge.to} waits for ${edge.from}`);
}

/**
 * What a ticket waits for on the graph, and what waits for it, in the order the list shows,
 * so the list says what the lines draw.
 */
export function neighboursOf(graph: Graph, id: string): { after: string[]; before: string[] } {
  const after: string[] = [];
  const before: string[] = [];
  for (const edge of graph.layout.edges) {
    if (edge.to === id) after.push(edge.from);
    if (edge.from === id) before.push(edge.to);
  }
  return { after, before };
}

/** "CLA-2", "CLA-2 and CLA-3", "CLA-2, CLA-3 and CLA-4". */
function andList(ids: readonly string[]): string {
  if (ids.length < 2) return ids.join('');
  return `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`;
}

/**
 * What the lines into and out of a ticket say, for a reader who cannot see them: "Waits for
 * CLA-2 and CLA-8. CLA-5 waits for it." Nothing when no line touches it.
 */
export function neighbourWords(graph: Graph, id: string): string | undefined {
  const { after, before } = neighboursOf(graph, id);
  const words: string[] = [];
  if (after.length > 0) words.push(`Waits for ${andList(after)}.`);
  if (before.length > 0) {
    words.push(`${andList(before)} ${before.length === 1 ? 'waits' : 'wait'} for it.`);
  }
  return words.length === 0 ? undefined : words.join(' ');
}

/** What a ticket outside the work is, beside its state. */
export function outsideWord(scope: Scope): string {
  return scope.kind === 'sprint' ? 'Outside this sprint' : 'Outside this epic';
}

/** The keys that move between tickets on the graph. */
export type Step = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/**
 * Where a key moves from a ticket: left to the first thing it waits for and right to the first
 * thing that waits for it, as the lines run; up and down through its column; Home and End to
 * the first and last ticket. Nothing when there is nowhere to go.
 */
export function stepFrom(graph: Graph, id: string, step: Step): string | undefined {
  const { after, before } = neighboursOf(graph, id);
  const nodeIds = (column: readonly Slot[]) =>
    column.flatMap((slot) => (slot.kind === 'node' ? [slot.id] : []));
  const all = graph.layout.columns.flatMap(nodeIds);
  switch (step) {
    case 'ArrowLeft':
      return after[0];
    case 'ArrowRight':
      return before[0];
    case 'Home':
      return all[0] === id ? undefined : all[0];
    case 'End':
      return all.at(-1) === id ? undefined : all.at(-1);
  }
  const column = graph.layout.columns.map(nodeIds).find((ids) => ids.includes(id)) ?? [];
  const at = column.indexOf(id);
  if (at < 0) return undefined;
  return column[step === 'ArrowUp' ? at - 1 : at + 1];
}
