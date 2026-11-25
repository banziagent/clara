/**
 * Every Clara project on this machine (D-166), the one used last first: what each holds, how
 * far its work has moved, and what waits for the person there. Open serves that project from
 * the same `clara serve`, on a port and with a key of its own, and the page goes there.
 *
 * Names and folders come from boards on this machine, written by people and agents, so they
 * are plain text. The list is read again when the tab is shown again, since other projects do
 * not send their changes here.
 */
import { useEffect, useState } from 'preact/hooks';
import { CallError, type ProjectCard } from '../../client/types.js';
import { Button, EmptyState } from '../../components/ui.js';
import { plural, relativeTime } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';

/** The work of a project in the order it flows, each a segment of its bar. */
const FLOW = [
  { status: 'todo', label: 'to do', tone: 'todo' },
  { status: 'in_progress', label: 'in progress', tone: 'progress' },
  { status: 'blocked', label: 'blocked', tone: 'blocked' },
  { status: 'in_review', label: 'in review', tone: 'review' },
  { status: 'done', label: 'done', tone: 'done' },
] as const;

/** The end of a long folder path, which names the project; the whole path is its title. */
export function shortFolder(root: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const parts = root.split(sep).filter(Boolean);
  return parts.length > 3 ? `…${sep}${parts.slice(-3).join(sep)}` : root;
}

/** When the project was used, no finer than the hour its mark is renewed in. */
function usedWhen(iso: string, now: number): string {
  return now - Date.parse(iso) < 3_600_000
    ? 'Used in the last hour'
    : `Used ${relativeTime(iso, now)}`;
}

function Flow({ card }: { card: ProjectCard }) {
  const shown = FLOW.filter((step) => card.tickets[step.status] > 0);
  const total = shown.reduce((sum, step) => sum + card.tickets[step.status], 0);
  const backlog = card.tickets.backlog;
  if (total === 0) {
    return (
      <p class="projects-quiet">
        {backlog === 0 ? 'No tickets yet.' : `${plural(backlog, 'ticket')} in the backlog.`}
      </p>
    );
  }
  return (
    <div class="projects-flow">
      <div class="projects-bar" aria-hidden="true">
        {shown.map((step) => (
          <span
            key={step.status}
            class={`projects-segment projects-tone-${step.tone}`}
            style={{ flexGrow: card.tickets[step.status] }}
          />
        ))}
      </div>
      <ul class="projects-counts">
        {shown.map((step) => (
          <li key={step.status} class="projects-count">
            <span class={`projects-dot projects-tone-${step.tone}`} aria-hidden="true" />
            {card.tickets[step.status]} {step.label}
          </li>
        ))}
        {backlog === 0 ? null : <li class="projects-count">{backlog} in the backlog</li>}
      </ul>
    </div>
  );
}

function Card({
  card,
  now,
  opening,
  onOpen,
}: {
  card: ProjectCard;
  now: number;
  opening: boolean;
  onOpen(card: ProjectCard): void;
}) {
  const id = `projects-${card.board.replace(/[^A-Za-z0-9]/g, '-')}`;
  return (
    <li class="projects-card" aria-labelledby={id}>
      <div class="projects-top">
        <span class="projects-mark" aria-hidden="true">
          {(card.key || card.name).slice(0, 1).toUpperCase()}
        </span>
        <h2 class="projects-heading" id={id}>
          <span class="projects-name">{card.name}</span>
          {card.key === '' ? null : <span class="projects-key">{card.key}</span>}
        </h2>
        {card.here ? (
          <a class="projects-here" href={formatRoute({ view: 'board', params: {} })}>
            This board
          </a>
        ) : (
          <Button
            size="sm"
            kind="primary"
            disabled={opening || card.problem !== undefined}
            onClick={() => onOpen(card)}
            aria-label={`Open ${card.name}`}
          >
            {opening ? 'Opening' : 'Open'}
          </Button>
        )}
      </div>
      <p class="projects-folder" title={card.root}>
        {shortFolder(card.root)}
      </p>
      {card.problem === undefined ? (
        <Flow card={card} />
      ) : (
        <p class="projects-problem" role="status">
          {card.problem.message} {card.problem.hint}
        </p>
      )}
      <p class="projects-meta">
        <span>{usedWhen(card.used, now)}</span>
        {card.sprint === undefined ? null : <span>Sprint {card.sprint}</span>}
        {card.needs_you > 0 ? <span class="projects-needs">{card.needs_you} need you</span> : null}
      </p>
    </li>
  );
}

export function ProjectsView() {
  const { store } = useClara();
  const [cards, setCards] = useState<ProjectCard[]>();
  const [problem, setProblem] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let live = true;
    store.projects().then(
      (value) => {
        if (!live) return;
        setCards(value);
        setProblem(undefined);
      },
      (error: unknown) => {
        if (live)
          setProblem(error instanceof CallError ? `${error.message} ${error.hint}` : String(error));
      },
    );
    return () => {
      live = false;
    };
  }, [store, asked]);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') setAsked((n) => n + 1);
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);

  const open = async (card: ProjectCard) => {
    setOpening(card.board);
    try {
      const { link } = await store.openProject(card.board);
      // Another port is another site to the browser: the board there keeps its own key.
      location.assign(link);
    } catch (error) {
      setOpening(undefined);
      const refusal = error instanceof CallError ? error : undefined;
      store.notify({
        tone: 'error',
        message: refusal?.message ?? `${card.name} did not open.`,
        ...(refusal?.hint === undefined ? {} : { hint: refusal.hint }),
      });
    }
  };

  const again = <Button onClick={() => setAsked((n) => n + 1)}>Read again</Button>;
  if (cards === undefined) {
    if (problem === undefined) return <div class="projects" aria-busy="true" />;
    return (
      <div class="projects">
        <EmptyState title="The projects could not be read." action={again}>
          {problem}
        </EmptyState>
      </div>
    );
  }
  const now = store.clock.value;
  return (
    <div class="projects">
      <header class="projects-header">
        <p class="projects-title">
          On this machine
          <span class="projects-total">{plural(cards.length, 'project')}</span>
        </p>
        {again}
      </header>
      {cards.length === 0 ? (
        <EmptyState title="No Clara project on this machine yet.">
          Run <code>npx clara init</code> in a repository to start one; it is listed from then on.
        </EmptyState>
      ) : (
        <ul class="projects-list">
          {cards.map((card) => (
            <Card
              key={card.board}
              card={card}
              now={now}
              opening={opening === card.board}
              onOpen={(chosen) => void open(chosen)}
            />
          ))}
        </ul>
      )}
      <p class="projects-note">
        A project is listed once any <code>clara</code> command has run in it.
      </p>
    </div>
  );
}
