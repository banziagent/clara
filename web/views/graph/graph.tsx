/**
 * The graph (SPEC D7, "Graph"; docs/DESIGN.md, "Graph"): the dependency graph of a sprint or an
 * epic, laid out by hand (layout.ts) so work flows left to right and a column holds what could
 * be worked on at the same time. During `clara work` it is the flight deck: a ticket an agent
 * is working on wears the agent's hue and says how long it has gone and what it has spent, and
 * the line above adds up how far the work has got, what is being spent, and when the work is
 * likely done (`insights.forecast`, arithmetic over the log).
 *
 * The work shown lives in the address (`#/graph?sprint=S3`, `#/graph?epic=CLA-4`); without one
 * it is the sprint the board is on. Each ticket is a link that opens it; the arrow keys follow
 * the lines, and each ticket says in words what it waits for and what waits for it.
 */
import type { TargetedKeyboardEvent } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type { Card } from '../../client/types.js';
import { Button, EmptyState, Hidden, Mark } from '../../components/ui.js';
import { ChevronDownIcon, StatusIcon } from '../../icons.js';
import { actorName, isAgent } from '../../lib/format.js';
import { hueOf } from '../../lib/hue.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { BoardLook } from '../board/look.js';
import { dateWord, type ForecastReading } from '../insights/facts.js';
import { useReading } from '../reading.js';
import {
  forecastInput,
  type Graph,
  type GraphNode,
  goingWords,
  graphOf,
  loopWords,
  neighboursOf,
  neighbourWords,
  outlookOf,
  outsideWord,
  progressOf,
  progressWords,
  runLine,
  type Scope,
  type Step,
  scopeChoices,
  scopeOf,
  stepFrom,
} from './facts.js';
import { draw, type Sizes } from './layout.js';

/** A ticket's box and the room around it, in CSS pixels; graph.css draws the box to match. */
const SIZES: Sizes = { nodeWidth: 216, nodeHeight: 104, passHeight: 8, columnGap: 48, rowGap: 12 };

const STEPS = new Set<string>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

function chooseScope(clara: Clara, scope: Scope): void {
  const board = clara.store.board.value;
  if (board === undefined) return;
  clara.ui.picker.value = {
    title: 'Show the graph of',
    placeholder: 'Find a sprint or an epic',
    choices: scopeChoices(clara.store.cards.value, board.sprints).map((choice) => ({
      id: `${choice.key}-${choice.id}`,
      label: choice.label,
      group: choice.key === 'sprint' ? 'Sprints' : 'Epics',
      current: choice.key === scope.kind && choice.id === scope.id,
      run: () => clara.router.go({ view: 'graph', params: { [choice.key]: choice.id } }),
    })),
  };
}

export function GraphView() {
  const clara = useClara();
  const { store, router } = clara;
  const board = store.board.value;
  if (board === undefined) return null;
  const params = router.route.value.params;
  const scope = scopeOf(params, store.cards.value, board.sprints);

  if (scope === undefined) {
    const wanted =
      params.epic !== undefined
        ? `There is no epic ${params.epic}.`
        : params.sprint !== undefined
          ? `There is no sprint ${params.sprint}.`
          : undefined;
    return (
      <div class="graph">
        <div class="graph-bar">
          <BoardLook here="graph" />
        </div>
        {wanted === undefined && !canChange(clara) ? (
          <EmptyState title="Nothing to draw yet.">
            The graph draws a sprint’s or an epic’s tickets and what each waits for. This board has
            no sprint, and no epic with tickets in it, yet.
          </EmptyState>
        ) : wanted === undefined ? (
          <EmptyState
            title="Nothing to draw yet."
            action={
              <a class="button button-secondary" href={formatRoute({ view: 'sprint', params: {} })}>
                Plan a sprint
              </a>
            }
          >
            The graph draws a sprint's or an epic's tickets and what each waits for. Plan a sprint,
            or put tickets in an epic.
          </EmptyState>
        ) : (
          <EmptyState
            title={wanted}
            action={
              <a class="button button-secondary" href={formatRoute({ view: 'graph', params: {} })}>
                Show the current work
              </a>
            }
          />
        )}
      </div>
    );
  }
  // Keyed by the work, so the ticket in focus belongs to one graph.
  return <GraphPage key={`${scope.kind}-${scope.id}`} scope={scope} />;
}

function GraphPage({ scope }: { scope: Scope }) {
  const clara = useClara();
  const { store } = clara;
  const cards = store.cards.value;
  const here = store.runs.value;
  const runs = here === undefined || isRefusal(here) ? undefined : here;
  const graph = useMemo(() => graphOf(scope, cards, runs), [scope, cards, runs]);
  const progress = progressOf(graph);
  const going = goingWords(progress);
  const loops = loopWords(graph);
  const work = `${scope.kind}-${scope.id}`;
  const forecast = useReading<ForecastReading>(
    clara,
    work,
    'insights.forecast',
    forecastInput(scope),
    `${work}@${store.board.value?.version ?? ''}`,
  );
  const today = new Date(store.clock.value).toISOString().slice(0, 10);

  return (
    <div class="graph">
      <div class="graph-bar">
        <BoardLook here="graph" />
        <Button
          size="sm"
          class="graph-switch"
          aria-haspopup="dialog"
          aria-label={`${scope.id}: show another sprint or epic`}
          onClick={() => chooseScope(clara, scope)}
        >
          {scope.id}
          <ChevronDownIcon size={14} />
        </Button>
        <h2 class="graph-name">{scope.name}</h2>
        {graph.nodes.size === 0 ? null : (
          <p class="graph-progress">
            {/* Each part ends a sentence for a screen reader; on the page, the gap parts them. */}
            <span>
              {progressWords(progress)}
              <Hidden>.</Hidden>
            </span>{' '}
            {forecast === undefined || isRefusal(forecast) ? null : (
              <Outlook forecast={forecast} today={today} />
            )}{' '}
            {going === undefined ? null : (
              <span class="graph-going">
                <span class="graph-going-dot" aria-hidden="true" />
                {going}
              </span>
            )}
          </p>
        )}
      </div>
      {loops.length === 0 ? null : (
        <p class="graph-loops" role="note">
          Left out of the drawing, because each closes a loop: {loops.join('; ')}. Run{' '}
          <code>clara doctor</code> to fix it.
        </p>
      )}
      {graph.nodes.size === 0 ? (
        <EmptyState
          title={`${scope.id} has no tickets yet.`}
          action={
            <a class="button button-secondary" href={formatRoute({ view: 'backlog', params: {} })}>
              Open the backlog
            </a>
          }
        >
          {!canChange(clara)
            ? 'Once it has tickets, the order they can be done in shows here.'
            : scope.kind === 'sprint'
              ? 'Add tickets to it from the backlog, and the order they can be done in shows here.'
              : 'Put tickets in this epic, and the order they can be done in shows here.'}
        </EmptyState>
      ) : (
        <Drawing graph={graph} scope={scope} />
      )}
    </div>
  );
}

/** When the work is likely done: "80% likely done by Thu 26 Nov, 40% by the sprint's end". */
function Outlook({ forecast, today }: { forecast: ForecastReading; today: string }) {
  const outlook = outlookOf(forecast.forecast);
  if (outlook === undefined) return null;
  if ('none' in outlook) return <span class="graph-outlook">{outlook.none}</span>;
  return (
    <span class="graph-outlook">
      80% likely done by <time dateTime={outlook.date}>{dateWord(outlook.date, today)}</time>
      {outlook.by === undefined ? null : `, ${outlook.by}% by the sprint’s end`}
      {outlook.rough ? ', a rough guess from little done so far' : null}
      <Hidden>.</Hidden>
    </span>
  );
}

function Drawing({ graph, scope }: { graph: Graph; scope: Scope }) {
  const { store } = useClara();
  const drawing = useMemo(() => draw(graph.layout, SIZES), [graph]);
  // The ticket the pointer or the keyboard is on: its lines and neighbours are drawn stronger.
  const [near, setNear] = useState<string | undefined>(undefined);
  const nodesRef = useRef<HTMLOListElement>(null);
  const touching = near === undefined ? undefined : neighboursOf(graph, near);
  const now = store.clock.value;

  const order = graph.layout.columns.flatMap((column) =>
    column.flatMap((slot) => (slot.kind === 'node' ? [slot.id] : [])),
  );

  const onKeyDown = (event: TargetedKeyboardEvent<HTMLOListElement>) => {
    if (!STEPS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const from = (event.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node;
    if (from === undefined) return;
    event.preventDefault();
    const to = stepFrom(graph, from, event.key as Step);
    if (to === undefined) return;
    nodesRef.current?.querySelector<HTMLElement>(`[data-node="${to}"] a`)?.focus();
  };

  return (
    <section
      class="graph-scroll"
      aria-label={`The order ${scope.id}'s tickets can be done in`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable by the keyboard to be scrolled.
      tabIndex={0}
    >
      <p class="graph-how">
        Each ticket sits right of what it waits for.{' '}
        <span class="graph-how-keys">The arrow keys follow the lines.</span>
        <span class="graph-how-touch">A graph wider than the screen scrolls sideways.</span>
      </p>
      <div
        class="graph-canvas"
        style={{ width: `${drawing.width}px`, height: `${drawing.height}px` }}
      >
        <svg
          class="graph-edges"
          width={drawing.width}
          height={drawing.height}
          viewBox={`0 0 ${drawing.width} ${drawing.height}`}
          aria-hidden="true"
          focusable="false"
        >
          {graph.layout.edges.map((edge, index) => {
            const from = graph.nodes.get(edge.from);
            const lit = near !== undefined && (edge.from === near || edge.to === near);
            const kind = [
              'graph-edge',
              from?.state === 'done' ? 'graph-edge-met' : 'graph-edge-open',
              lit ? 'graph-edge-near' : '',
            ];
            return (
              <path
                key={`${edge.from}-${edge.to}`}
                class={kind.join(' ').trim()}
                d={drawing.paths[index]}
              />
            );
          })}
        </svg>
        <ol class="graph-nodes" ref={nodesRef} onKeyDown={onKeyDown}>
          {order.map((id) => {
            const node = graph.nodes.get(id);
            const at = drawing.nodes.get(id);
            if (node === undefined || at === undefined) return null;
            const neighbour =
              touching !== undefined &&
              (touching.after.includes(id) || touching.before.includes(id));
            return (
              <li
                key={id}
                data-node={id}
                class="graph-place"
                style={{
                  left: `${at.x}px`,
                  top: `${at.y}px`,
                  width: `${SIZES.nodeWidth}px`,
                  height: `${SIZES.nodeHeight}px`,
                }}
                onPointerEnter={() => setNear(id)}
                onPointerLeave={() => setNear((current) => (current === id ? undefined : current))}
                onFocusIn={() => setNear(id)}
                onFocusOut={() => setNear((current) => (current === id ? undefined : current))}
              >
                <GraphTicket
                  node={node}
                  scope={scope}
                  now={now}
                  near={near === id || neighbour}
                  words={neighbourWords(graph, id)}
                />
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function GraphTicket({
  node,
  scope,
  now,
  near,
  words,
}: {
  node: GraphNode;
  scope: Scope;
  now: number;
  near: boolean;
  words: string | undefined;
}) {
  const { card, state, word, run, outside } = node;
  const holder = card.assignee;
  const agent = holder !== undefined && isAgent(holder);
  const kind = ['graph-node', `graph-node-${state}`];
  if (outside) kind.push('graph-node-outside');
  if (agent) kind.push('graph-node-agent', `hue-${hueOf(actorName(holder))}`);
  if (run !== undefined) kind.push('graph-node-going');
  if (near) kind.push('graph-node-near');
  const described = words === undefined ? undefined : `graph-${card.id}-lines`;
  return (
    <a
      class={kind.join(' ')}
      href={formatRoute({ view: 'graph', params: {}, ticket: card.id })}
      aria-describedby={described}
    >
      <span class="graph-node-top">
        <span class="graph-node-id">{card.id}</span>
        <span class="graph-node-state">
          <StatusIcon status={card.status} size={14} />
          {word}
        </span>
      </span>
      <span class="graph-node-title">{card.title}</span>
      <Foot card={card} scope={scope} node={node} now={now} />
      {described === undefined ? null : (
        <span id={described} class="visually-hidden">
          {words}
        </span>
      )}
    </a>
  );
}

/** The ticket's last line: the run going on it, else whether it is outside, else its holder. */
function Foot({
  card,
  scope,
  node,
  now,
}: {
  card: Card;
  scope: Scope;
  node: GraphNode;
  now: number;
}) {
  const holder = card.assignee;
  if (node.run !== undefined) {
    return (
      <span class="graph-node-foot graph-node-run">
        <span class="graph-node-dot" aria-hidden="true" />
        <span class="graph-node-foot-text">{runLine(node.run, now)}</span>
      </span>
    );
  }
  if (node.outside) {
    return <span class="graph-node-foot graph-node-away">{outsideWord(scope)}</span>;
  }
  if (holder === undefined && card.points === undefined) return null;
  return (
    <span class="graph-node-foot">
      {holder === undefined ? null : (
        <>
          <Mark actor={holder} size="sm" />
          <span class="graph-node-foot-text">{actorName(holder)}</span>
        </>
      )}
      {card.points === undefined ? null : (
        <span class="graph-node-points">
          {card.points} {card.points === 1 ? 'point' : 'points'}
        </span>
      )}
    </span>
  );
}
