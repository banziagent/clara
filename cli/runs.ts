/**
 * The runs on this machine (D8): `clara runs` lists them, `clara logs` shows what one did, as
 * it happens with -f, and `clara stop` stops one from another terminal. Runs live in
 * `.clara/.local`, which is never committed, so these see only the runs started here.
 */
import { hostname } from 'node:os';
import { reconcile } from '../library/conductor/dispatch.js';
import { processAlive } from '../library/conductor/process.js';
import { type DailySpend, type RunStore, runStore } from '../library/conductor/runs.js';
import { ULID } from '../library/env.js';
import { fail } from '../library/errors.js';
import type { Ask } from '../library/model/ask.js';
import { isTicketId, normalizeTicketId } from '../library/model/ids.js';
import type { RunLogLine, RunOutcome, RunRecord } from '../library/model/run.js';
import { loadBoard } from '../library/ops/load.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { askLines } from './asks.js';
import { dollars, firstLine, indent, plural, table, took, when } from './print.js';
import type { Context } from './run.js';
import { WHY } from './start.js';

/** How a run ended, in a word or two. */
export const ENDED: Record<RunOutcome, string> = {
  review: 'handed in',
  approved: 'approved',
  changes: 'sent back',
  commented: 'commented',
  blocked: 'blocked',
  failed: 'failed',
  limit: 'stopped at a limit',
  stopped: 'stopped',
  crashed: 'crashed',
};

/** How often `clara logs -f` and `clara stop` look at the run again. */
const POLL_MS = 250;
/** How long `clara stop` waits for the run to end: the conductor's look, the grace, and more. */
const STOP_WAIT_MS = 60_000;

function storeOf(context: Context): RunStore {
  const session = context.session();
  if (session.local === undefined) {
    throw fail(
      'NO_RUN',
      'This board keeps no runs: it has no local folder on this machine.',
      'Runs are kept in .clara/.local of a checkout where agents ran.',
    );
  }
  return runStore(session.local, { env: context.io.env });
}

/** Whether an outcome is the run doing its job, a person's turn, or something gone wrong. */
export function outcomeTone(outcome: RunOutcome): 'good' | 'wait' | 'bad' {
  if (outcome === 'review' || outcome === 'approved' || outcome === 'commented') return 'good';
  return outcome === 'blocked' || outcome === 'stopped' || outcome === 'changes' ? 'wait' : 'bad';
}

/** An outcome's word, coloured by its tone. */
export function paintOutcome(context: Context, outcome: RunOutcome, word = ENDED[outcome]): string {
  const p = context.printer.paint;
  const tone = outcomeTone(outcome);
  return tone === 'good' ? p.green(word) : tone === 'wait' ? p.yellow(word) : p.red(word);
}

function stateWord(context: Context, run: RunRecord): string {
  const p = context.printer.paint;
  if (run.state === 'running') return p.cyan('running');
  if (run.state === 'checking') return p.cyan('checking');
  return paintOutcome(context, run.outcome ?? 'crashed');
}

/**
 * The run a person names: by its id, or by its ticket, whose newest run it is. `going` asks
 * for a run still going, as stopping one does.
 */
async function findRun(
  context: Context,
  store: RunStore,
  ref: string,
  going = false,
): Promise<RunRecord> {
  if (ULID.test(ref)) {
    const run = await store.get(ref);
    if (run === undefined) {
      throw fail(
        'NO_RUN',
        `No run on this machine has the id ${ref}.`,
        'clara runs lists the runs here.',
        {
          run: ref,
        },
      );
    }
    return run;
  }
  const { config } = await loadBoard(context.session().storage);
  let ticket: string;
  try {
    ticket = normalizeTicketId(ref, config.key);
  } catch {
    ticket = '';
  }
  if (!isTicketId(ticket)) {
    throw fail(
      'INVALID_ID',
      `"${firstLine(ref, 40)}" is neither a run id nor a ticket id.`,
      `Name a ticket, as ${config.key}-12, or a run, as clara runs shows them.`,
    );
  }
  const runs = (await store.list()).runs.filter(
    (run) => run.ticket === ticket && (!going || run.state !== 'finished'),
  );
  const newest = runs[0];
  if (newest === undefined) {
    throw fail(
      'NO_RUN',
      going
        ? `${ticket} has no run going on this machine.`
        : `${ticket} has no runs on this machine.`,
      'clara runs lists the runs here.',
      { ticket },
    );
  }
  return newest;
}

export async function runRuns(context: Context, input: Record<string, unknown>): Promise<number> {
  const session = context.session();
  const now = session.env.clock.now();
  const limit = input.limit === undefined ? 20 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1) {
    throw fail(
      'INVALID_INPUT',
      '--limit must be a whole number of 1 or more.',
      'Write --limit 50.',
    );
  }
  const listed = await context.call<{
    runs: RunRecord[];
    total: number;
    day: DailySpend;
    going: number;
    waiting: Ask[];
  }>(findOperation('run.list') as AnyOperation, {
    ...(typeof input.ticket === 'string' && { ticket: input.ticket }),
    limit,
  });
  const { runs: shown, total, day, going, waiting } = listed.value;
  if (context.globals.json) {
    context.json({ runs: shown, total, day, waiting });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  if (total === 0) {
    context.out([
      typeof input.ticket === 'string'
        ? 'No runs of that ticket on this machine.'
        : 'No runs on this machine yet.',
      p.dim('clara start <id> starts one; clara work starts every ready ticket.'),
    ]);
    return 0;
  }
  const rows = shown.map((run) => [
    p.bold(run.ticket),
    stateWord(context, run),
    `agent:${run.agent}${run.purpose === 'review' ? p.dim(' (review)') : ''}`,
    took(run, now),
    dollars(run.usage.cost_usd),
    when(run.started),
    p.dim(run.id),
  ]);
  const more = total > shown.length ? p.dim(` (newest ${shown.length}; --limit shows more)`) : '';
  context.out([
    ...table(rows, context.printer.columns, 2),
    '',
    `${plural(total, 'run')}${going > 0 ? `, ${going} going` : ''}${more}.`,
    p.dim(
      `Agents here spent ${dollars(day.spent)} in the last 24 hours, of a ${dollars(day.ceiling)} daily ceiling.`,
    ),
    ...(waiting.length === 0
      ? []
      : [
          '',
          p.bold(`Waiting for you (${waiting.length})`),
          ...waiting.flatMap((ask) => askLines(context, ask, `${p.bold(ask.ticket)} `)),
        ]),
  ]);
  return 0;
}

/** One event of the run as a line or a few. Agent text is shown, never obeyed: `out` makes it safe. */
function eventLines(context: Context, line: RunLogLine): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 12);
  const at = p.dim(line.ts.slice(11, 19));
  const event = line.event;
  const text = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  switch (event.type) {
    case 'session':
      return [
        `${at} ${p.dim(`session ${text('id')}${text('model') === '' ? '' : `, ${text('model')}`}`)}`,
      ];
    case 'text': {
      // What the agent said, whole, each line under the first lined up after the time.
      const said = text('text').trim();
      if (said === '') return [];
      const [head = '', ...rest] = said.split('\n');
      return [`${at} ${head}`, ...(rest.length === 0 ? [] : indent(rest.join('\n'), '         '))];
    }
    case 'tool':
      return [`${at} ${p.dim('·')} ${firstLine(text('summary'), room)}`];
    case 'permission_request':
      return [`${at} ${p.yellow('asks')} ${firstLine(text('summary'), room)}`];
    case 'permission_denied':
      return [`${at} ${p.yellow('refused')} ${firstLine(text('summary'), room)}`];
    case 'usage': {
      const cost = typeof event.cost_usd === 'number' ? `, ${dollars(event.cost_usd)}` : '';
      const turns =
        typeof event.turns === 'number' ? plural(event.turns, 'turn') : 'turns not given';
      return [`${at} ${p.dim(`${turns}${cost}`)}`];
    }
    case 'result':
      return [
        `${at} ${event.ok === true ? p.green('done') : p.yellow('stopped')} ${firstLine(text('text'), room)}`,
      ];
    case 'error':
      return [`${at} ${p.red('error')} ${firstLine(text('message'), room)}`];
    default:
      // A kind of event a newer Clara wrote: shown by its name, never dropped silently.
      return [`${at} ${p.dim(event.type)}`];
  }
}

/** The checks an attempt ended with. */
function gateLines(context: Context, run: RunRecord, attempt: number): string[] {
  const p = context.printer.paint;
  const found = run.attempts.find((each) => each.n === attempt);
  if (found === undefined || found.gates.length === 0 || found.commit === null) return [];
  return [
    `  Checks on ${found.commit.slice(0, 12)}`,
    ...found.gates.map(
      (gate) =>
        `    ${gate.passed ? p.green('✓') : p.red('✗')} ${gate.name}${gate.passed || gate.exit_code === null ? '' : p.dim(`  exit ${gate.exit_code}`)}`,
    ),
  ];
}

function headLines(context: Context, run: RunRecord): string[] {
  const p = context.printer.paint;
  const model = run.model === null ? '' : ` with ${run.model}`;
  return [
    `${p.bold(run.ticket)} · agent:${run.agent}${model}${run.purpose === 'review' ? ' · review' : ''} · ${p.dim(`run ${run.id}`)}`,
    p.dim(`Started ${when(run.started)} by ${run.by}, on ${run.branch}.`),
  ];
}

function endLines(context: Context, run: RunRecord): string[] {
  const spent = `${plural(run.attempts.length, 'attempt')}, ${took(run)}, ${dollars(run.usage.cost_usd)}`;
  const reason = run.reason === null || run.reason === '' ? '' : `: ${run.reason}`;
  return ['', `${stateWord(context, run)}${reason}`, context.printer.paint.dim(spent)];
}

const sleep = (ms: number, stop: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    stop.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export async function runLogs(context: Context, input: Record<string, unknown>): Promise<number> {
  const store = storeOf(context);
  const first = await findRun(context, store, String(input.run));
  const follow = input.follow === true;
  const raw = input.raw === true;
  // Ctrl-C ends the following, never the run.
  const stop = new AbortController();
  if (follow) void context.io.until?.().then(() => stop.abort());

  if (context.globals.json) {
    let run = first;
    while (follow && run.state !== 'finished' && !stop.signal.aborted) {
      await sleep(POLL_MS, stop.signal);
      run = (await store.get(run.id)) ?? run;
    }
    context.json({ run, events: await store.events(run.id) });
    return 0;
  }
  if (context.globals.quiet) return 0;

  if (raw) {
    let shown = 0;
    let run = first;
    for (;;) {
      const text = await store.readLog(run.id);
      if (text.length > shown) {
        context.out(text.slice(shown).replace(/\n$/, '').split('\n'));
        shown = text.length;
      }
      if (!follow || run.state === 'finished' || stop.signal.aborted) break;
      await sleep(POLL_MS, stop.signal);
      run = (await store.get(run.id)) ?? run;
    }
    return 0;
  }

  context.out(headLines(context, first));
  let run = first;
  let shownEvents = 0;
  let attempt = 0;
  for (;;) {
    const events = await store.events(run.id);
    for (const line of events.slice(shownEvents)) {
      if (line.attempt !== attempt) {
        if (attempt !== 0) context.out(gateLines(context, run, attempt));
        attempt = line.attempt;
        const reason = run.attempts.find((each) => each.n === attempt)?.why;
        context.out([
          '',
          context.printer.paint.bold(`Attempt ${attempt}`) +
            (reason === undefined ? '' : context.printer.paint.dim(` · ${WHY[reason]}`)),
        ]);
      }
      context.out(eventLines(context, line));
    }
    shownEvents = events.length;
    if (run.state === 'finished') {
      if (attempt !== 0) context.out(gateLines(context, run, attempt));
      context.out(endLines(context, run));
      break;
    }
    if (!follow || stop.signal.aborted) {
      context.out([
        '',
        context.printer.paint.dim(
          `The run is still ${run.state === 'checking' ? 'running its checks' : 'going'}. clara logs ${run.ticket} -f follows it.`,
        ),
      ]);
      break;
    }
    await sleep(POLL_MS, stop.signal);
    run = (await store.get(run.id)) ?? run;
  }
  return 0;
}

export async function runStop(context: Context, input: Record<string, unknown>): Promise<number> {
  const store = storeOf(context);
  const session = context.session();
  const run = await findRun(context, store, String(input.run), true);
  const p = context.printer.paint;
  const human = !context.globals.json && !context.globals.quiet;
  if (run.state === 'finished') {
    throw fail(
      'NO_RUN',
      `The run ${run.id} of ${run.ticket} has ended already: ${ENDED[run.outcome ?? 'crashed']}.`,
      `clara logs ${run.id} shows how it went.`,
      { run: run.id, ticket: run.ticket },
    );
  }
  if (run.host !== hostname()) {
    throw fail(
      'NO_RUN',
      `The run of ${run.ticket} is going on another machine, ${run.host}.`,
      'Stop it on that machine, where the conductor runs.',
      { run: run.id, ticket: run.ticket, host: run.host },
    );
  }

  let ended: RunRecord;
  if (!processAlive(run.conductor_pid)) {
    // Nothing is running it any more: the run is closed as a crash, and its ticket says so.
    await reconcile(session, { env: context.io.env });
    ended = (await store.get(run.id)) ?? run;
  } else {
    const by = await context.actor();
    await store.requestStop(run.id, { by, at: session.env.clock.now().toISOString() });
    if (human) context.out([`Asked ${p.bold(run.ticket)}'s run to stop. Waiting for it to end…`]);
    const stop = new AbortController();
    void context.io.until?.().then(() => stop.abort());
    const deadline = Date.now() + STOP_WAIT_MS;
    let current = run;
    while (current.state !== 'finished' && Date.now() < deadline && !stop.signal.aborted) {
      await sleep(POLL_MS, stop.signal);
      current = (await store.get(run.id)) ?? current;
    }
    ended = current;
  }

  if (context.globals.json) {
    context.json({ run: ended });
  } else if (human) {
    if (ended.state === 'finished') {
      const reason = ended.reason === null || ended.reason === '' ? '' : `: ${ended.reason}`;
      context.out([`${p.bold(ended.ticket)} ${stateWord(context, ended)}${reason}`]);
    } else {
      context.out([
        p.yellow(
          `${ended.ticket}'s run has not ended yet. The conductor stops it when it next looks.`,
        ),
        p.dim(`clara runs ${ended.ticket} shows when it has.`),
      ]);
    }
  }
  return ended.state === 'finished' ? 0 : 1;
}
