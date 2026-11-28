/**
 * The workspace's home (D13, 2): every project of the workspace, each with what is in progress,
 * what is blocked and what needs you, so one page answers "where do things stand" across
 * repositories. It is offered only when the board is one project of a workspace.
 *
 * Only this board's tickets open here; another project's are on its own board, so they are
 * shown, not linked. The page reads the home again when this board changes, and when the tab
 * is shown again, since other projects do not send their changes here. Ticket text is written
 * by agents and strangers, so it is plain text, never markup.
 */
import { useEffect, useState } from 'preact/hooks';
import { CallError, type Home, type HomeItem, type HomeProject } from '../../client/types.js';
import { Actor, Button, EmptyState, Skeleton } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { ProjectHome } from './project-home.js';

const SHOWN = 5;

const WHY: Record<NonNullable<HomeItem['why']>, string> = {
  blocked: 'waits on your answer',
  review: 'waits for your review',
  mention: 'mentions you',
};

function Item({ item, project }: { item: HomeItem; project: HomeProject }) {
  const label = (
    <>
      <span class="home-id">{item.id}</span>
      <span class="home-title">{item.title}</span>
    </>
  );
  return (
    <li class="home-item">
      {project.current ? (
        <a class="home-ticket" href={formatRoute({ view: 'home', params: {}, ticket: item.id })}>
          {label}
        </a>
      ) : (
        <span class="home-ticket">{label}</span>
      )}
      <span class="home-meta">
        {item.why === undefined ? null : <span class="home-why">{WHY[item.why]}</span>}
        {item.assignee === null ? null : <Actor actor={item.assignee} />}
      </span>
      {item.question === undefined ? null : <p class="home-question">{item.question}</p>}
    </li>
  );
}

function Group({
  title,
  items,
  project,
}: {
  title: string;
  items: readonly HomeItem[];
  project: HomeProject;
}) {
  if (items.length === 0) return null;
  const id = `home-${project.key}-${title.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <div class="home-group">
      <h3 class="home-group-title" id={id}>
        {title} <span class="home-count">{items.length}</span>
      </h3>
      <ul class="home-list" aria-labelledby={id}>
        {items.slice(0, SHOWN).map((item) => (
          <Item key={item.id} item={item} project={project} />
        ))}
      </ul>
      {items.length > SHOWN ? <p class="home-more">and {items.length - SHOWN} more</p> : null}
    </div>
  );
}

function Project({ project }: { project: HomeProject }) {
  const id = `home-${project.key}`;
  const quiet =
    project.in_progress.length + project.blocked.length + project.needs_you.length === 0;
  return (
    <section class="home-project" aria-labelledby={id} data-project={project.key}>
      <h2 class="home-heading" id={id}>
        <span class="home-key">{project.key}</span>
        <span class="home-name">{project.name}</span>
        {project.current ? <span class="home-current">this board</span> : null}
      </h2>
      {project.problem === undefined ? null : (
        <p class="home-problem" role="status">
          {project.problem.message} {project.problem.hint}
        </p>
      )}
      {project.problem === undefined && quiet ? (
        <p class="home-quiet">Nothing in progress, blocked or waiting on you.</p>
      ) : null}
      <Group title="Needs you" items={project.needs_you} project={project} />
      <Group title="Blocked" items={project.blocked} project={project} />
      <Group title="In progress" items={project.in_progress} project={project} />
    </section>
  );
}

export function WorkspaceHome() {
  const { store } = useClara();
  const [home, setHome] = useState<Home | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [asked, setAsked] = useState(0);
  // This board's version: when it moves, its part of the home has changed.
  const version = store.board.value?.version;

  useEffect(() => {
    let live = true;
    store.home().then(
      (value) => {
        if (!live) return;
        setHome(value);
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
  }, [store, version, asked]);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') setAsked((n) => n + 1);
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);

  const again = <Button onClick={() => setAsked((n) => n + 1)}>Read again</Button>;
  if (home === undefined) {
    if (problem === undefined)
      return (
        <div class="home" aria-busy="true">
          <Skeleton />
        </div>
      );
    return (
      <div class="home">
        <EmptyState title="The workspace could not be read." action={again}>
          {problem}
        </EmptyState>
      </div>
    );
  }
  return (
    <div class="home">
      <header class="home-header">
        <p class="home-workspace">
          {home.workspace.name}
          <span class="home-total">
            {home.projects.length === 1 ? '1 project' : `${home.projects.length} projects`}
          </span>
        </p>
        {again}
      </header>
      {problem === undefined ? null : (
        <p class="home-problem" role="status">
          {problem}
        </p>
      )}
      {home.projects.map((project) => (
        <Project key={project.key} project={project} />
      ))}
    </div>
  );
}

/** Home (D-164): the workspace's projects when the board is one of a workspace, else this one's. */
export function HomeView() {
  const { store } = useClara();
  return store.workspace.value === undefined ? <ProjectHome /> : <WorkspaceHome />;
}
