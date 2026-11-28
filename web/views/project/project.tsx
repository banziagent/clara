/**
 * The project (D-164): its brief, read first, with the editor behind a button; and, as a
 * second tab, its notes, playbooks and decisions (the docs view). The brief is `idea.md`: the
 * planning chat writes it far more often than a person does, so the page shows it as it reads.
 *
 * The brief is written by people and agents, so it goes through the sanitising Markdown
 * renderer like every other text on the board.
 */
import { useEffect, useState } from 'preact/hooks';
import type { CallError } from '../../client/types.js';
import { Markdown } from '../../components/markdown.js';
import { Button, EmptyState, Skeleton } from '../../components/ui.js';
import { ViewTabs } from '../../components/view-tabs.js';
import { isAgent } from '../../lib/format.js';
import { canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { DocsView } from '../docs/docs.js';

interface Idea {
  text: string;
  exists: boolean;
}

function Brief() {
  const clara = useClara();
  const { store } = clara;
  const version = store.board.value?.version ?? '';
  const [idea, setIdea] = useState<Idea | CallError>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    void store.read<Idea>('idea.get', {}).then((answer) => {
      if (live) setIdea(answer);
    });
    return () => {
      live = false;
    };
  }, [store, version, again]);
  if (idea === undefined)
    return (
      <div class="project-brief" aria-busy="true">
        <Skeleton />
      </div>
    );
  if (isRefusal(idea)) {
    return (
      <div class="project-brief">
        <EmptyState
          title={idea.message}
          action={<Button onClick={() => setAgain((count) => count + 1)}>Try again</Button>}
        >
          {idea.hint}
        </EmptyState>
      </div>
    );
  }
  const writes = canChange(clara) && !isAgent(store.me.value);
  const edit = (
    <a class="button button-secondary button-sm" href={formatRoute({ view: 'idea', params: {} })}>
      {idea.text.trim() === '' ? 'Write the brief' : 'Edit the brief'}
    </a>
  );
  const plan = (
    <a class="button button-quiet button-sm" href={formatRoute({ view: 'plan', params: {} })}>
      See the plan
    </a>
  );
  if (idea.text.trim() === '') {
    return (
      <div class="project-brief">
        <EmptyState title="No brief yet." action={writes ? edit : undefined}>
          The brief says what the project is for, who it is for and what done looks like. The
          planning chat writes it when you ask Claude to use Clara, and every ticket’s chat reads
          its start before it works.
        </EmptyState>
      </div>
    );
  }
  return (
    <div class="project-brief">
      <div class="project-actions">
        {writes ? edit : null}
        {plan}
      </div>
      <article class="project-brief-text">
        <Markdown text={idea.text} />
      </article>
    </div>
  );
}

export function ProjectView() {
  const { router } = useClara();
  const notes = router.route.value.view === 'docs';
  return (
    <div class="project-view">
      <div class="agents-bar">
        <ViewTabs
          label="Show"
          tabs={[
            { href: formatRoute({ view: 'project', params: {} }), title: 'Brief', here: !notes },
            { href: formatRoute({ view: 'docs', params: {} }), title: 'Notes', here: notes },
          ]}
        />
      </div>
      <div class="agents-body">{notes ? <DocsView /> : <Brief />}</div>
    </div>
  );
}
