/**
 * How each agent's work went, per agent and model, read from the log (D11, D-118). The unit is
 * a hand-in: an agent's `completed` event on a ticket, judged by the next verdict on it
 * (`approved`, `changes_requested` or `rejected`). From the hand-ins come the scorecards:
 * tickets finished, the share approved the first time they were judged, how long work took
 * from the agent's claim to the hand-in that was approved, and what the runs cost. The
 * hand-ins themselves, with their verdicts, are the outcome-labelled rows a model router can
 * learn from (`clara scorecard --export`).
 *
 * Spend comes from `run_finished` events, so only runs Clara started have any: work an agent
 * did in its own session is counted, and costs nothing here. A run's model is the one its
 * `run_started` event names; a hand-in's is the model of the run it was made in, else of the
 * agent's last run on the ticket, else none.
 */
import { replayEach } from '../log/replay.js';
import type { Event } from '../model/types.js';

export const VERDICTS = ['approved', 'changes_requested', 'rejected'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One hand-in, as the export writes it. */
export interface HandIn {
  ticket: string;
  agent: string;
  model: string | null;
  handed_in: string;
  /** 1 for the agent's first hand-in of the ticket, 2 after it was sent back once, and so on. */
  attempt: number;
  /** Absent while the work waits for a verdict. */
  verdict?: Verdict;
  judged?: string;
  judged_by?: string;
  /** Hours from the agent's claim to this hand-in; absent when the log has no claim. */
  hours?: number;
  /** The agent's runs on the ticket that led to this hand-in, and what they cost. */
  runs: number;
  spend_usd: number;
  /** The ticket's estimate when it was handed in. */
  points?: number;
}

export interface ScorecardRow {
  agent: string;
  model: string | null;
  handed_in: number;
  /** Hand-ins approved. */
  finished: number;
  /** Tickets whose first hand-in was judged, and how many of those were approved then. */
  judged: number;
  first_pass: number;
  /** `first_pass / judged`, to two decimals; none before anything was judged. */
  first_pass_rate: number | null;
  /** Average hours from the claim to the approved hand-in, to one decimal. */
  avg_hours: number | null;
  /** Every run of this agent and model, work and review, and their spend. */
  runs: number;
  spend_usd: number;
  /** What the runs of each finished ticket cost, on average, and per point of the pointed ones. */
  avg_spend_usd: number | null;
  spend_per_point: number | null;
}

export interface Scorecard {
  rows: ScorecardRow[];
  hand_ins: HandIn[];
}

export interface ScorecardOptions {
  /** Count only hand-ins made and runs ended at or after this moment, in milliseconds. */
  since?: number;
}

const HOUR = 60 * 60 * 1000;
const cents = (value: number) => Math.round(value * 100) / 100;
const tenth = (value: number) => Math.round(value * 10) / 10;

interface RunSeen {
  agent: string;
  model: string | null;
  ticket: string;
  work: boolean;
  /** The hand-in made while this run went on; its spend is added when the run ends. */
  handIn?: Working;
}

/** A hand-in as it is being read, with what the rows need and the export leaves out. */
interface Working extends HandIn {
  time: number;
  /** Hand-ins of one agent on one ticket between a claim and an approval or a rejection. */
  cycle: number;
  /** The cost of finishing the ticket: every run of its cycle, filled in at the end. */
  finishSpend?: number;
}

export function scorecard(events: readonly Event[], options: ScorecardOptions = {}): Scorecard {
  const runs = new Map<string, RunSeen>();
  /** The work run each agent has going on each ticket, by `ticket agent`. */
  const active = new Map<string, string>();
  /** Spend of an agent's runs on a ticket that ended before any hand-in took them. */
  const loose = new Map<string, { runs: number; spend: number }>();
  const lastModel = new Map<string, string | null>();
  /** When the agent claimed the ticket, for the cycle that is open. */
  const claimed = new Map<string, number>();
  const attempts = new Map<string, number>();
  const cycles = new Map<string, number>();
  let cycleCount = 0;
  /** The hand-in on each ticket waiting for its verdict. */
  const waiting = new Map<string, Working>();
  const handIns: Working[] = [];
  const runTotals = new Map<string, { runs: number; spend: number }>();
  const since = options.since ?? Number.NEGATIVE_INFINITY;

  const pair = (ticket: string, agent: string) => `${ticket} ${agent}`;
  const cycleOf = (key: string) => {
    let cycle = cycles.get(key);
    if (cycle === undefined) {
      cycleCount += 1;
      cycle = cycleCount;
      cycles.set(key, cycle);
    }
    return cycle;
  };

  replayEach(events, (event, time, _before, tickets) => {
    const ticketId = event.ticket;
    if (ticketId === undefined) return;
    const data = event.data ?? {};
    switch (event.kind) {
      case 'claimed': {
        if (!isAgent(event.actor)) return;
        const key = pair(ticketId, event.actor);
        if (!claimed.has(key)) claimed.set(key, time);
        return;
      }
      case 'run_started': {
        const run = text(data.run);
        const agent = text(data.agent);
        if (run === undefined || agent === undefined) return;
        const model = text(data.model) ?? null;
        const work = data.purpose !== 'review';
        runs.set(run, { agent, model, ticket: ticketId, work });
        if (!work) return;
        const key = pair(ticketId, agent);
        active.set(key, run);
        lastModel.set(key, model);
        if (!claimed.has(key)) claimed.set(key, time);
        return;
      }
      case 'run_finished': {
        const run = text(data.run);
        const seen = run === undefined ? undefined : runs.get(run);
        if (run === undefined || seen === undefined) return;
        const cost = typeof data.cost_usd === 'number' && data.cost_usd > 0 ? data.cost_usd : 0;
        const key = pair(seen.ticket, seen.agent);
        if (active.get(key) === run) active.delete(key);
        if (time >= since) {
          const totals = runTotals.get(rowKey(seen.agent, seen.model)) ?? { runs: 0, spend: 0 };
          totals.runs += 1;
          totals.spend += cost;
          runTotals.set(rowKey(seen.agent, seen.model), totals);
        }
        if (!seen.work) return;
        if (seen.handIn !== undefined) {
          seen.handIn.runs += 1;
          seen.handIn.spend_usd += cost;
        } else {
          const pending = loose.get(key) ?? { runs: 0, spend: 0 };
          pending.runs += 1;
          pending.spend += cost;
          loose.set(key, pending);
        }
        return;
      }
      case 'completed': {
        if (!isAgent(event.actor)) return;
        const key = pair(ticketId, event.actor);
        const runId = active.get(key);
        const run = runId === undefined ? undefined : runs.get(runId);
        const attempt = (attempts.get(key) ?? 0) + 1;
        attempts.set(key, attempt);
        const start = claimed.get(key);
        const pending = loose.get(key) ?? { runs: 0, spend: 0 };
        loose.delete(key);
        const points = tickets.get(ticketId)?.points;
        const handIn: Working = {
          ticket: ticketId,
          agent: event.actor,
          model: run?.model ?? lastModel.get(key) ?? null,
          handed_in: event.ts,
          attempt,
          runs: pending.runs,
          spend_usd: pending.spend,
          ...(start !== undefined && start <= time && { hours: tenth((time - start) / HOUR) }),
          ...(points !== undefined && { points }),
          time,
          cycle: cycleOf(key),
        };
        if (run !== undefined) run.handIn = handIn;
        waiting.set(ticketId, handIn);
        handIns.push(handIn);
        return;
      }
      case 'approved':
      case 'changes_requested':
      case 'rejected': {
        const handIn = waiting.get(ticketId);
        if (handIn === undefined) return;
        waiting.delete(ticketId);
        // Event kinds are an open union, so the case labels above do not narrow it.
        const verdict = event.kind as Verdict;
        handIn.verdict = verdict;
        handIn.judged = event.ts;
        handIn.judged_by = event.actor;
        if (verdict === 'changes_requested') return;
        // Approved or turned down: taking the ticket again starts a new cycle, and attempt 1.
        const key = pair(ticketId, handIn.agent);
        claimed.delete(key);
        cycles.delete(key);
        attempts.delete(key);
        return;
      }
      default:
        return;
    }
  });

  // What finishing cost: every run of the cycle that ended in an approval.
  const cycleSpend = new Map<number, number>();
  for (const handIn of handIns) {
    cycleSpend.set(handIn.cycle, (cycleSpend.get(handIn.cycle) ?? 0) + handIn.spend_usd);
  }
  const counted = handIns.filter((handIn) => handIn.time >= since);
  const rows = new Map<string, ScorecardRow & { hours: number[]; spends: number[] }>();
  const rowOf = (agent: string, model: string | null) => {
    const key = rowKey(agent, model);
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        agent,
        model,
        handed_in: 0,
        finished: 0,
        judged: 0,
        first_pass: 0,
        first_pass_rate: null,
        avg_hours: null,
        runs: 0,
        spend_usd: 0,
        avg_spend_usd: null,
        spend_per_point: null,
        hours: [],
        spends: [],
      };
      rows.set(key, row);
    }
    return row;
  };
  const pointSpend = new Map<string, { spend: number; points: number }>();
  for (const handIn of counted) {
    const row = rowOf(handIn.agent, handIn.model);
    row.handed_in += 1;
    if (handIn.attempt === 1 && handIn.verdict !== undefined) {
      row.judged += 1;
      if (handIn.verdict === 'approved') row.first_pass += 1;
    }
    if (handIn.verdict !== 'approved') continue;
    row.finished += 1;
    if (handIn.hours !== undefined) row.hours.push(handIn.hours);
    const spend = cycleSpend.get(handIn.cycle) ?? 0;
    handIn.finishSpend = spend;
    row.spends.push(spend);
    if (handIn.points !== undefined && handIn.points > 0) {
      const key = rowKey(handIn.agent, handIn.model);
      const sum = pointSpend.get(key) ?? { spend: 0, points: 0 };
      sum.spend += spend;
      sum.points += handIn.points;
      pointSpend.set(key, sum);
    }
  }
  for (const [key, totals] of runTotals) {
    const [agent, model] = splitKey(key);
    const row = rowOf(agent, model);
    row.runs = totals.runs;
    row.spend_usd = cents(totals.spend);
  }
  const out: ScorecardRow[] = [];
  for (const [key, { hours, spends, ...row }] of rows) {
    row.first_pass_rate =
      row.judged === 0 ? null : Math.round((row.first_pass / row.judged) * 100) / 100;
    row.avg_hours = hours.length === 0 ? null : tenth(sum(hours) / hours.length);
    row.avg_spend_usd = spends.length === 0 ? null : cents(sum(spends) / spends.length);
    const perPoint = pointSpend.get(key);
    row.spend_per_point =
      perPoint === undefined || perPoint.points === 0
        ? null
        : cents(perPoint.spend / perPoint.points);
    out.push(row);
  }
  out.sort(
    (a, b) =>
      b.finished - a.finished ||
      a.agent.localeCompare(b.agent) ||
      (a.model ?? '').localeCompare(b.model ?? ''),
  );
  return {
    rows: out,
    hand_ins: counted.map(({ time: _time, cycle: _cycle, finishSpend: _spend, ...handIn }) => ({
      ...handIn,
      spend_usd: Math.round(handIn.spend_usd * 10_000) / 10_000,
    })),
  };
}

const isAgent = (actor: string): boolean => actor.startsWith('agent:');
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
/** A row's key: the agent, a space, then the model, or nothing for no model. */
const rowKey = (agent: string, model: string | null) => `${agent} ${model ?? ''}`;
function splitKey(key: string): [string, string | null] {
  const space = key.indexOf(' ');
  const model = key.slice(space + 1);
  return [key.slice(0, space), model === '' ? null : model];
}
