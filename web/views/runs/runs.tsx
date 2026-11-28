/**
 * The runs (SPEC D7, "Runs"): every agent run on the machine serving the page, going and
 * past, with its status, ticket, time and spend, and for the one chosen, its record and its
 * log as it grows. What agents ask leave to do comes first, in the warm colour, because a run
 * is waiting on it (D-107). The list follows the board: a run's start and end are board
 * events, and while one is going the store asks again every two seconds (web/state/store.ts).
 *
 * Everything an agent wrote, its log and its gates' output, is shown as text, never as markup.
 * A person can stop a run going here (`run.stop`); its conductor ends it, as `clara stop` does.
 */
import { useEffect, useState } from 'preact/hooks';
import type { CallError, Run, RunLogLine, RunPage, Runs } from '../../client/types.js';
import { AskItem } from '../../components/ask.js';
import { Actor, Button, EmptyState, Hidden, Mark, Skeleton, Time } from '../../components/ui.js';
import { ArrowLeftIcon, RunIcon } from '../../icons.js';
import {
  dollars,
  duration,
  type LogEntry,
  logEntry,
  runTone,
  runTook,
  runWord,
  sinceStart,
} from '../../lib/runs.js';
import { stopRun } from '../../state/actions.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';

/** How often a going run's log is asked for what is new. */
export const LOG_MS = 1000;

const runsRoute = (run?: string) =>
  formatRoute({
    view: 'agents',
    params: run === undefined ? { show: 'runs' } : { show: 'runs', run },
  });

/** The day's spend against the board's ceiling, and what runs going hold back. */
function Spend({ runs }: { runs: Runs }) {
  const { store } = useClara();
  const { day, going } = runs;
  return (
    <p class="runs-spend">
      <span>
        <strong>{dollars(day.spent)}</strong> spent of {dollars(day.ceiling)} in the last 24 hours
      </span>
      {day.reserved > 0 ? (
        <span>
          {dollars(day.reserved)} held for {going === 1 ? 'the run' : `${going} runs`} going
        </span>
      ) : null}
      <span>{dollars(day.left)} left</span>
      {day.frees === null ? null : (
        <span>
          Room for another run <Time iso={day.frees} now={store.clock.value} />
        </span>
      )}
    </p>
  );
}

function RunRow({ run, chosen }: { run: Run; chosen: boolean }) {
  const { store } = useClara();
  const card = store.byId.value.get(run.ticket);
  const now = store.clock.value;
  return (
    <li class="run-row">
      <a
        class="run-link"
        href={runsRoute(run.id)}
        aria-current={chosen ? 'true' : undefined}
        aria-describedby={`run-${run.id}-facts`}
      >
        <RunIcon tone={runTone(run, card)} size={16} />
        <span class="run-ticket">
          <span class="run-id">{run.ticket}</span>
          <span class="run-title">{card?.title ?? 'A ticket no longer on the board'}</span>
        </span>
        <span class="run-word">{runWord(run)}</span>
      </a>
      <p class="run-facts" id={`run-${run.id}-facts`}>
        <Mark actor={`agent:${run.agent}`} size="sm" />
        <span>{run.purpose === 'review' ? 'Reviewing' : 'Working'}</span>
        <span>{runTook(run, now)}</span>
        <span>{dollars(run.usage.cost_usd)}</span>
        <span class="run-when">
          <Time iso={run.started} now={now} />
        </span>
      </p>
    </li>
  );
}

/**
 * A run's log from its first event, asked again every second for what is new while the run
 * goes on, a page at a time. A run that has ended is read once to its end.
 */
function useRunLog(
  clara: Clara,
  id: string,
): { page?: RunPage; lines: RunLogLine[]; error?: CallError } {
  const [state, setState] = useState<{
    id: string;
    page?: RunPage;
    lines: RunLogLine[];
    error?: CallError;
  }>({ id, lines: [] });
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lines: RunLogLine[] = [];
    const ask = async (from: number) => {
      const answer = await clara.store.read<RunPage>('run.get', { run: id, from });
      if (!live) return;
      if (isRefusal(answer)) {
        setState({ id, lines, error: answer });
        return;
      }
      lines = [...lines, ...answer.events];
      setState({ id, page: answer, lines });
      // The record counts its events: a log longer than a page is read on at once.
      if (answer.next < answer.run.events && answer.events.length > 0) void ask(answer.next);
      else if (answer.run.state !== 'finished')
        timer = setTimeout(() => void ask(answer.next), LOG_MS);
    };
    setState({ id, lines: [] });
    void ask(0);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [clara, id]);
  return state.id === id ? state : { lines: [] };
}

function Line({ entry, line, started }: { entry: LogEntry; line: RunLogLine; started: string }) {
  return (
    <li class={`log-line log-${entry.kind}`}>
      <time class="log-when" dateTime={line.ts}>
        {sinceStart(started, line.ts)}
      </time>
      <span class="log-label">{entry.label}</span>
      {entry.text === '' ? null : <span class="log-text">{entry.text}</span>}
    </li>
  );
}

function Limits({ run, now }: { run: Run; now: number }) {
  const took = (run.ended === null ? now : Date.parse(run.ended)) - Date.parse(run.started);
  const { limits, usage } = run;
  return (
    <dl class="run-limits">
      <div>
        <dt>Spent</dt>
        <dd>
          {dollars(usage.cost_usd)} of {dollars(limits.max_budget_usd)}
        </dd>
      </div>
      <div>
        <dt>Turns</dt>
        <dd>
          {usage.turns} of {limits.max_turns}
        </dd>
      </div>
      <div>
        <dt>Time</dt>
        <dd>
          {duration(took)} of {duration(limits.max_minutes * 60_000)}
        </dd>
      </div>
    </dl>
  );
}

function Attempts({ run }: { run: Run }) {
  if (run.attempts.length === 0) return null;
  const WHY = {
    start: 'Started',
    checks: 'Again, after checks failed',
    answer: 'Again, with an answer',
    changes: 'Again, with changes asked for',
  } as const;
  return (
    <section class="run-section" aria-labelledby={`attempts-${run.id}`}>
      <h3 class="run-heading" id={`attempts-${run.id}`}>
        Attempts
      </h3>
      <ol class="run-attempts">
        {run.attempts.map((attempt) => (
          <li key={attempt.n} class="run-attempt">
            <p class="run-attempt-line">
              <span class="run-attempt-n">{attempt.n}</span>
              <span>{WHY[attempt.why]}</span>
              <span>{dollars(attempt.cost_usd)}</span>
              {attempt.commit === null ? null : (
                <code class="run-commit">{attempt.commit.slice(0, 7)}</code>
              )}
            </p>
            {attempt.gates.length === 0 ? null : (
              <ul class="run-gates">
                {attempt.gates.map((gate) => (
                  <li key={gate.name} class={gate.passed ? 'gate gate-passed' : 'gate gate-failed'}>
                    <span class="gate-name">{gate.name}</span>
                    <span class="gate-word">
                      {gate.passed
                        ? 'passed'
                        : gate.exit_code === null
                          ? 'did not finish'
                          : `failed with ${gate.exit_code}`}
                    </span>
                    <span class="gate-took">{duration(gate.duration_ms)}</span>
                    {gate.passed || gate.tail === '' ? null : (
                      <pre class="gate-tail">{gate.tail}</pre>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function RunDetail({ id, listed }: { id: string; listed: Run | undefined }) {
  const clara = useClara();
  const { store } = clara;
  const now = store.clock.value;
  const { page, lines, error } = useRunLog(clara, id);
  const run = page?.run ?? listed;
  if (run === undefined) {
    if (error === undefined)
      return (
        <section class="run-detail" aria-busy="true">
          <Skeleton />
        </section>
      );
    return (
      <section class="run-detail">
        <EmptyState
          title="That run is not here."
          action={
            <a class="button button-secondary" href={runsRoute()}>
              All runs
            </a>
          }
        >
          {error.message} {error.hint}
        </EmptyState>
      </section>
    );
  }
  const card = store.byId.value.get(run.ticket);
  const going = run.state !== 'finished';
  return (
    <section class="run-detail run-body" aria-labelledby="run-detail-title">
      <a class="run-back" href={runsRoute()}>
        <ArrowLeftIcon size={14} />
        All runs
      </a>
      <header class="run-head">
        <h2 class="run-detail-title" id="run-detail-title">
          <RunIcon tone={runTone(run, card)} size={18} />
          <span class="run-detail-word">{runWord(run)}</span>{' '}
          <a class="run-detail-ticket" href={`#/ticket/${encodeURIComponent(run.ticket)}`}>
            {run.ticket}
            {card === undefined ? null : <span class="run-title"> {card.title}</span>}
          </a>
        </h2>
        <p class="run-by">
          <Actor actor={`agent:${run.agent}`} />
          <span>
            {run.purpose === 'review' ? 'reviewing' : 'working'} on <code>{run.branch}</code>
            {run.model === null ? '' : `, ${run.model}`}
          </span>
          <span class="run-when">
            started <Time iso={run.started} now={now} />
          </span>
        </p>
        {run.reason === null ? null : <p class="run-reason">{run.reason}</p>}
      </header>
      <Limits run={run} now={now} />
      <Attempts run={run} />
      <section class="run-section" aria-labelledby={`log-${run.id}`}>
        <h3 class="run-heading" id={`log-${run.id}`}>
          Log <span class="run-live">{going ? 'following, ' : ''}time from the start</span>
        </h3>
        {lines.length === 0 ? (
          <p class="run-quiet">
            {going ? 'Nothing yet; the agent’s first words show here.' : 'This run left no log.'}
          </p>
        ) : (
          // While the run goes on, what it adds is read out as it comes, as a log is.
          <div role="log" aria-labelledby={`log-${run.id}`}>
            <ol class="run-log">
              {lines.map((line, n) => (
                <Line
                  key={`${line.ts}-${n}`}
                  entry={logEntry(line)}
                  line={line}
                  started={run.started}
                />
              ))}
            </ol>
          </div>
        )}
        {error === undefined ? null : (
          <p class="run-quiet" role="status">
            {error.message}
          </p>
        )}
      </section>
      {going ? <Stop clara={clara} run={run} /> : null}
    </section>
  );
}

function Stop({ clara, run }: { clara: Clara; run: Run }) {
  const [asked, setAsked] = useState(false);
  if (!canChange(clara)) {
    return (
      <p class="run-quiet">
        Stop it from a terminal on this machine with <code>clara stop {run.ticket}</code>.
      </p>
    );
  }
  return (
    <p class="run-stop">
      <Button
        size="sm"
        disabled={asked}
        onClick={async () => {
          setAsked(true);
          if (!(await stopRun(clara, run))) setAsked(false);
        }}
      >
        {asked ? 'Stopping…' : 'Stop this run'}
      </Button>
      <span class="run-quiet">
        The ticket stays with the agent, so starting it again carries on.
      </span>
    </p>
  );
}

export function RunsView() {
  const { store, router } = useClara();
  const runs = store.runs.value;
  const chosen = router.route.value.params.run;
  if (runs === undefined)
    return (
      <div class="runs" aria-busy="true">
        <Skeleton />
      </div>
    );
  if (isRefusal(runs)) {
    return (
      <div class="runs">
        <EmptyState
          title={
            runs.code === 'NO_RUN' ? 'Runs show where they run.' : 'The runs could not be read.'
          }
        >
          {runs.code === 'NO_RUN' ? (
            <>
              Agents run on a person’s machine with <code>clara start</code>. Open the board there
              with <code>clara serve</code> to follow them, and answer what they ask, here.
            </>
          ) : (
            `${runs.message} ${runs.hint}`
          )}
        </EmptyState>
      </div>
    );
  }
  const asks = store.needs.value.asks;
  if (runs.runs.length === 0 && asks.length === 0) {
    return (
      <div class="runs">
        <EmptyState
          title="No agent has run here yet."
          action={
            <a class="button button-secondary" href={formatRoute({ view: 'board', params: {} })}>
              Back to the board
            </a>
          }
        >
          Start one from a terminal with <code>clara start</code> and a ticket’s id. It shows here
          while it works, with its log, what it spends and anything it asks.
        </EmptyState>
      </div>
    );
  }
  const listed = chosen === undefined ? undefined : runs.runs.find((run) => run.id === chosen);
  return (
    <div class={chosen === undefined ? 'runs runs-split' : 'runs runs-split runs-chosen'}>
      <div class="runs-list-pane">
        <Spend runs={runs} />
        {asks.length === 0 ? null : (
          <section aria-labelledby="runs-asks">
            <h2 class="needs-heading" id="runs-asks">
              Agents asking <span class="needs-count">{asks.length}</span>
            </h2>
            <ul class="needs-list">
              {asks.map((ask) => (
                <AskItem key={ask.id} ask={ask} />
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="runs-all">
          <h2 class="runs-heading" id="runs-all">
            Runs <span class="runs-count">{runs.total}</span>
            {runs.going === 0 ? null : <span class="runs-going">{runs.going} going</span>}
          </h2>
          <ol class="runs-list">
            {runs.runs.map((run) => (
              <RunRow key={run.id} run={run} chosen={run.id === chosen} />
            ))}
          </ol>
          {runs.total > runs.runs.length ? (
            <p class="run-quiet">
              The newest {runs.runs.length} of {runs.total}; <code>clara runs</code> lists them all.
            </p>
          ) : null}
        </section>
      </div>
      {chosen === undefined ? (
        <div class="run-detail run-detail-none">
          <p class="run-quiet">
            <Hidden>No run chosen. </Hidden>Choose a run to read its log.
          </p>
        </div>
      ) : (
        <RunDetail key={chosen} id={chosen} listed={listed} />
      )}
    </div>
  );
}
