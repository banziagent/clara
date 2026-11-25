/**
 * A project's home (D-164): what waits for the person, which chats are open now, the sprint,
 * and a plan waiting for a yes. Each part links to the page that holds the whole of it.
 *
 * Ticket titles and plan summaries are written by agents and strangers, so they are text,
 * never markup.
 */
import { useEffect, useState } from 'preact/hooks';
import type { PlanSummary } from '../../client/types.js';
import { plural } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { ChatRow, FIRST_WORDS, openFirst } from '../agents/agents.js';
import { shownSprint, sizeText, sprintCards, tallyOf, timeText } from '../sprint/facts.js';

function Waiting() {
  const { store } = useClara();
  const { asks, questions, reviews, mentions } = store.needs.value;
  const asking = openFirst(store.chats.value?.chats ?? []).filter(
    (chat) => chat.state === 'waiting',
  ).length;
  const lines = [
    {
      count: asking,
      words: (n: number) => `${plural(n, 'chat')} waiting in ${n === 1 ? 'its' : 'their'} terminal`,
      view: 'agents' as const,
    },
    {
      count: questions.length,
      words: (n: number) => `${plural(n, 'question')} to answer`,
      view: 'needs' as const,
    },
    {
      count: reviews.length,
      words: (n: number) => `${plural(n, 'ticket')} to review`,
      view: 'needs' as const,
    },
    {
      count: asks.length,
      words: (n: number) => `${plural(n, 'request')} to allow or refuse`,
      view: 'needs' as const,
    },
    { count: mentions.length, words: (n: number) => plural(n, 'mention'), view: 'needs' as const },
  ].filter((line) => line.count > 0);
  return (
    <section class="ph-part" aria-labelledby="ph-needs">
      <h2 class="ph-heading" id="ph-needs">
        Waiting for you
      </h2>
      {lines.length === 0 ? (
        <p class="ph-quiet">Nothing waits for you.</p>
      ) : (
        <ul class="ph-list">
          {lines.map((line) => (
            <li key={line.words(1)}>
              <a class="ph-link ph-warm" href={formatRoute({ view: line.view, params: {} })}>
                {line.words(line.count)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Working() {
  const { store } = useClara();
  const all = store.chats.value?.chats ?? [];
  const open = openFirst(all);
  return (
    <section class="ph-part" aria-labelledby="ph-working">
      <h2 class="ph-heading" id="ph-working">
        Working now
      </h2>
      {all.length === 0 ? (
        <p class="ph-quiet">
          No chat has joined yet. In Claude Code, in this project, say “{FIRST_WORDS}”
        </p>
      ) : open.length === 0 ? (
        <p class="ph-quiet">
          No chat is open. Start one from a ticket’s Work block, or see{' '}
          <a href={formatRoute({ view: 'agents', params: {} })}>Agents</a>.
        </p>
      ) : (
        <ul class="chat-list">
          {open.map((chat) => (
            <ChatRow key={chat.id} chat={chat} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Sprint() {
  const { store } = useClara();
  const board = store.board.value;
  if (board === undefined) return null;
  const sprint = shownSprint(board.sprints, undefined);
  if (sprint === undefined || sprint.status === 'closed') return null;
  const tally = tallyOf(sprintCards(board.tickets, sprint.id));
  const today = new Date(store.clock.value).toISOString().slice(0, 10);
  return (
    <section class="ph-part" aria-labelledby="ph-sprint">
      <h2 class="ph-heading" id="ph-sprint">
        Sprint
      </h2>
      <p>
        <a class="ph-link" href={formatRoute({ view: 'sprint', params: {} })}>
          {sprint.id} {sprint.name}
        </a>
      </p>
      <p class="ph-quiet">
        <span class="ph-when">{timeText(sprint, today)}.</span> {tally.done} of{' '}
        {sizeText(tally.tickets, tally.points)} done.
      </p>
    </section>
  );
}

function PlanNotice() {
  const { store } = useClara();
  const version = store.board.value?.version ?? '';
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  useEffect(() => {
    let live = true;
    void store.read<{ plans: PlanSummary[] }>('plan.list', { status: 'review' }).then((answer) => {
      if (live) setPlans(isRefusal(answer) ? [] : answer.plans);
    });
    return () => {
      live = false;
    };
  }, [store, version]);
  const plan = plans[0];
  if (plan === undefined) return null;
  return (
    <div class="ph-plan" role="status">
      <p>
        <strong>A plan waits for your yes.</strong> {plan.summary}
      </p>
      <p class="ph-quiet">
        {plural(plan.epics, 'epic')}, {plural(plan.stories, 'story', 'stories')}
        {plan.changes === 0 ? '' : `, ${plural(plan.changes, 'change')}`}.
      </p>
      <a
        class="button button-primary button-sm"
        href={formatRoute({ view: 'plan', params: { plan: plan.id } })}
      >
        Review the plan
      </a>
    </div>
  );
}

export function ProjectHome() {
  return (
    <div class="ph">
      <PlanNotice />
      <div class="ph-grid">
        <Waiting />
        <Working />
        <Sprint />
      </div>
    </div>
  );
}
