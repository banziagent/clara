/**
 * The plan beside the idea (SPEC D7, D10, D-120): the plan an agent proposed with `clara plan`,
 * as an outline to edit. Each epic holds its stories; each item is kept or left out with its
 * box and changed with Edit; the changes to tickets on the board, the tickets the idea no
 * longer needs, the suggested sprints, the risks and the open questions follow. Applying puts
 * every kept item on the board as one change, which Undo takes back.
 *
 * Plans are kept on the machine serving the page (`.clara/.local/plans`), not on the board, so
 * the page asks for them again every few seconds while the plan shows, when the window comes
 * back into focus, and whenever the board changes: a plan proposed in a terminal shows here
 * without a reload.
 *
 * Everything in a plan was written by an agent, so all of it is shown as text, never as markup.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  CallError,
  Plan,
  PlanApplied,
  PlanChange,
  PlanEpic,
  PlanObsolete,
  PlanShown,
  PlanStory,
  PlanSummary,
} from '../../client/types.js';
import { Dialog } from '../../components/dialog.js';
import { Actor, Button, EmptyState, Field, Skeleton, Time } from '../../components/ui.js';
import { CopyIcon } from '../../icons.js';
import { copyFirstWords, FIRST_WORDS } from '../../lib/first-words.js';
import { isAgent, PRIORITIES, plural, priorityLabel, shortDate } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { pendingEdits } from './pending.js';
import {
  appliedMessage,
  type Branch,
  branches,
  changeFacts,
  editOf,
  firstPlan,
  formOf,
  holds,
  type ItemForm,
  type ItemKind,
  itemName,
  STORY_TYPES,
  sprintName,
  statusWord,
  storyFacts,
  withSkip,
} from './plan-tree.js';

/** How often the plan is asked for again while it shows. */
export const PLAN_POLL_MS = 3000;

type Item = PlanEpic | PlanStory | PlanChange | PlanObsolete;

interface Editing {
  kind: ItemKind;
  item: Item;
}

/** Two readings that say the same, so a poll that finds nothing new draws nothing again. */
function same(a: unknown, b: unknown): boolean {
  if (a instanceof Error || b instanceof Error) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

const ticketHref = (id: string) => formatRoute({ view: 'board', params: {}, ticket: id });

export function PlanPane() {
  const { store, router } = useClara();
  const version = store.board.value?.version ?? '';
  const me = store.me.value;
  const person = me !== undefined && !isAgent(me);
  const wanted = router.route.value.params.plan;

  const [tick, setTick] = useState(0);
  const [list, setList] = useState<PlanSummary[] | CallError>();
  const [shown, setShown] = useState<PlanShown | CallError>();
  const [editing, setEditing] = useState<Editing>();
  const [discarding, setDiscarding] = useState(false);
  const [saving, setSaving] = useState<'apply' | 'discard'>();
  // The edits on their way; `edited` counts them back so the page draws what they hold.
  const pending = useRef(pendingEdits());
  const [, setEdited] = useState(0);
  const [into, setInto] = useState<'todo' | 'backlog'>('todo');
  const [withSprints, setWithSprints] = useState(true);
  // Counts the changes sent, so a read that left before one cannot show the plan from before it.
  const changes = useRef(0);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') setTick((count) => count + 1);
    };
    const timer = setInterval(again, PLAN_POLL_MS);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, []);

  useEffect(() => {
    let live = true;
    void store.read<{ plans: PlanSummary[] }>('plan.list', {}).then((answer) => {
      if (!live) return;
      const next = isRefusal(answer) ? answer : answer.plans;
      setList((before) => (same(before, next) ? before : next));
    });
    return () => {
      live = false;
    };
  }, [store, version, tick]);

  const plans = list === undefined || isRefusal(list) ? [] : list;
  const chosen =
    wanted !== undefined && plans.some((plan) => plan.id === wanted)
      ? wanted
      : firstPlan(plans)?.id;

  useEffect(() => {
    if (chosen === undefined) return;
    let live = true;
    const sent = changes.current;
    void store.read<PlanShown>('plan.show', { id: chosen }).then((answer) => {
      if (!live || sent !== changes.current || pending.current.items.length > 0) return;
      setShown((before) => (same(before, answer) ? before : answer));
    });
    return () => {
      live = false;
    };
  }, [store, chosen, version, tick]);

  if (list === undefined)
    return (
      <div class="plan" aria-busy="true">
        <Skeleton />
      </div>
    );
  if (isRefusal(list)) {
    return (
      <div class="plan">
        <EmptyState
          title={list.message}
          action={<Button onClick={() => setTick((count) => count + 1)}>Try again</Button>}
        >
          {list.hint}
        </EmptyState>
      </div>
    );
  }
  if (chosen === undefined) {
    return (
      <div class="plan">
        <EmptyState
          title="No plan yet."
          action={
            <Button icon={<CopyIcon size={14} />} onClick={() => void copyFirstWords(store.notify)}>
              Copy what to say
            </Button>
          }
        >
          Save the idea, then in Claude Code, in this project, say “{FIRST_WORDS}” Claude proposes
          epics, stories and sprints, which show here for you to edit. Apply the plan here, or tell
          the chat yes. Without a chat, <code>clara plan</code> in a terminal proposes one too.
        </EmptyState>
      </div>
    );
  }
  if (shown === undefined || (!isRefusal(shown) && shown.plan.id !== chosen)) {
    return (
      <div class="plan" aria-busy="true">
        <Skeleton />
      </div>
    );
  }
  if (isRefusal(shown)) {
    return (
      <div class="plan">
        <EmptyState
          title={shown.message}
          action={<Button onClick={() => setTick((count) => count + 1)}>Try again</Button>}
        >
          {shown.hint}
        </EmptyState>
      </div>
    );
  }

  const { plan, problems, tickets } = shown;
  const open = plan.status === 'review' && person;
  const key = store.board.value?.config.key ?? '';

  /** Changes one item; a refusal comes back for the caller to show. */
  const edit = async (item: string, change: Record<string, unknown>) => {
    changes.current += 1;
    pending.current.start(item);
    setEdited((count) => count + 1);
    const answer = await store.act<PlanShown>(
      'plan.edit',
      { id: plan.id, item, ...change },
      { quiet: true },
    );
    const next = pending.current.finish(item);
    setEdited((count) => count + 1);
    if (next === 'read') setTick((count) => count + 1);
    if (isRefusal(answer)) return answer;
    if (next === 'take') setShown(answer.value);
    return undefined;
  };

  /** Sets one item's box on the plan shown, leaving every other change on it as it is. */
  const showKept = (item: string, kept: boolean) =>
    setShown((before) =>
      before === undefined || isRefusal(before)
        ? before
        : { ...before, plan: withSkip(before.plan, item, !kept) },
    );

  const keep = async (item: string, kept: boolean) => {
    // Shown at once; the answer brings the plan's problems with it, a refusal puts it back.
    showKept(item, kept);
    const refused = await edit(item, { skip: !kept });
    if (refused !== undefined) {
      showKept(item, !kept);
      store.notify({ tone: 'error', message: refused.message, hint: refused.hint });
    }
  };

  const busy = pending.current.items;

  const apply = async () => {
    if (saving !== undefined || busy.length > 0) return;
    changes.current += 1;
    setSaving('apply');
    const answer = await store.act<PlanApplied>(
      'plan.apply',
      { id: plan.id, status: into, sprints: withSprints },
      { quiet: true },
    );
    setSaving(undefined);
    if (isRefusal(answer)) {
      store.notify({ tone: 'error', message: answer.message, hint: answer.hint });
      setTick((count) => count + 1);
      return;
    }
    setShown({ plan: answer.value.plan, problems: [], tickets });
    const change = answer.events[0];
    store.notify({
      tone: 'info',
      message: appliedMessage(answer.value),
      ...(change === undefined
        ? {}
        : {
            action: {
              label: 'Undo',
              run: () =>
                void store.act(
                  'activity.undo',
                  { change },
                  { done: 'Undone. The plan waits for review again.' },
                ),
            },
          }),
    });
  };

  const discard = async () => {
    changes.current += 1;
    setSaving('discard');
    const answer = await store.act<{ plan: Plan; changed: boolean }>(
      'plan.discard',
      { id: plan.id },
      { quiet: true },
    );
    setSaving(undefined);
    setDiscarding(false);
    if (isRefusal(answer)) {
      store.notify({ tone: 'error', message: answer.message, hint: answer.hint });
      return;
    }
    setShown({ plan: answer.value.plan, problems: [], tickets });
    store.notify({ tone: 'info', message: 'Discarded the plan. It stays on this machine.' });
  };

  const row = { plan, open, busy, keep, onEdit: setEditing };
  const tree = branches(plan, tickets, key);
  const kept = (sprint: number) =>
    plan.stories.filter((story) => !story.skip && story.sprint === sprint).length;

  return (
    <div class="plan">
      <div class="plan-head">
        {plans.length > 1 ? (
          <label class="plan-pick">
            <span class="visually-hidden">Plan</span>
            <select
              class="select select-sm"
              value={plan.id}
              onChange={(event) => router.setParams({ plan: event.currentTarget.value })}
            >
              {plans.map((each) => (
                <option key={each.id} value={each.id}>
                  {statusWord(each.status)} · {shortDate(each.created)} · {holds(each)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p class="plan-meta">
          <span class={`plan-status plan-status-${plan.status}`}>{statusWord(plan.status)}</span>
          <span>
            Proposed by <Actor actor={plan.by} />{' '}
            <Time iso={plan.created} now={store.clock.value} />
          </span>
          {plan.applied === undefined ? null : (
            <span>
              Applied by <Actor actor={plan.applied.by} />{' '}
              <Time iso={plan.applied.ts} now={store.clock.value} />
            </span>
          )}
        </p>
      </div>
      <p class="plan-summary">{plan.summary}</p>

      {problems.length > 0 ? (
        <div class="plan-problems" id="plan-problems" role="status">
          <p class="plan-problems-title">
            {problems.length === 1
              ? 'One thing stops this plan from being applied:'
              : `${problems.length} things stop this plan from being applied:`}
          </p>
          <ul class="plan-problems-list">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <section class="plan-section" aria-labelledby="plan-work">
        <h3 class="plan-heading" id="plan-work">
          Epics and stories
        </h3>
        {tree.length === 0 ? (
          <p class="plan-none">The plan adds no epics or stories.</p>
        ) : (
          <ul class="plan-tree">
            {tree.map((branch) => (
              <BranchNode
                key={
                  branch.epic.kind === 'plan'
                    ? branch.epic.epic.ref
                    : branch.epic.kind === 'board'
                      ? branch.epic.id
                      : '-'
                }
                branch={branch}
                {...row}
              />
            ))}
          </ul>
        )}
      </section>

      {plan.changes.length > 0 ? (
        <section class="plan-section" aria-labelledby="plan-changes">
          <h3 class="plan-heading" id="plan-changes">
            Changes to tickets on the board
          </h3>
          <ul class="plan-list">
            {plan.changes.map((change) => (
              <li key={change.id}>
                <ItemRow
                  kind="change"
                  item={change}
                  title={tickets[change.id]?.title ?? 'A ticket no longer on the board'}
                  facts={changeFacts(change)}
                  keepLabel={`Make the change to ${change.id}`}
                  {...row}
                />
                <p class="plan-reason">{change.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plan.obsolete.length > 0 ? (
        <section class="plan-section" aria-labelledby="plan-obsolete">
          <h3 class="plan-heading" id="plan-obsolete">
            No longer needed
          </h3>
          <ul class="plan-list">
            {plan.obsolete.map((item) => (
              <li key={item.id}>
                <ItemRow
                  kind="obsolete"
                  item={item}
                  title={tickets[item.id]?.title ?? 'A ticket no longer on the board'}
                  facts={['archived when applied']}
                  keepLabel={`Archive ${item.id}`}
                  {...row}
                />
                <p class="plan-reason">{item.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plan.sprints.length > 0 ? (
        <section class="plan-section" aria-labelledby="plan-sprints">
          <h3 class="plan-heading" id="plan-sprints">
            Suggested sprints
          </h3>
          <ol class="plan-sprints">
            {plan.sprints.map((sprint, index) => (
              <li key={sprint.name}>
                <span class="plan-title">{sprint.name}</span>
                <span class="plan-facts">{plural(kept(index + 1), 'story', 'stories')}</span>
                {sprint.goal === undefined ? null : <p class="plan-reason">{sprint.goal}</p>}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {plan.risks.length > 0 ? (
        <section class="plan-section" aria-labelledby="plan-risks">
          <h3 class="plan-heading" id="plan-risks">
            Risks
          </h3>
          <ul class="plan-notes">
            {plan.risks.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {plan.questions.length > 0 ? (
        <section class="plan-section" aria-labelledby="plan-questions">
          <h3 class="plan-heading" id="plan-questions">
            Open questions
          </h3>
          <ul class="plan-notes">
            {plan.questions.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {plan.status !== 'review' ? null : open ? (
        <div class="plan-actions">
          <label class="plan-option">
            <span>New tickets go to</span>
            <select
              class="select select-sm"
              value={into}
              onChange={(event) => setInto(event.currentTarget.value as 'todo' | 'backlog')}
            >
              <option value="todo">To do</option>
              <option value="backlog">The backlog</option>
            </select>
          </label>
          {plan.sprints.length > 0 ? (
            <label class="plan-option">
              <input
                type="checkbox"
                checked={withSprints}
                onChange={(event) => setWithSprints(event.currentTarget.checked)}
              />
              <span>Make the suggested sprints</span>
            </label>
          ) : null}
          <span class="plan-actions-end">
            <Button kind="quiet" onClick={() => setDiscarding(true)}>
              Discard
            </Button>
            <Button
              kind="primary"
              disabled={saving !== undefined || busy.length > 0 || problems.length > 0}
              aria-describedby={problems.length > 0 ? 'plan-problems' : undefined}
              onClick={() => void apply()}
            >
              {saving === 'apply' ? 'Applying…' : 'Apply the plan'}
            </Button>
          </span>
        </div>
      ) : (
        <p class="plan-note">Only people edit and apply a plan; agents propose one.</p>
      )}

      <Dialog
        open={discarding}
        title="Discard this plan?"
        size="sm"
        onClose={() => setDiscarding(false)}
        footer={
          <>
            <Button onClick={() => setDiscarding(false)}>Keep it</Button>
            <Button
              kind="danger-filled"
              disabled={saving === 'discard' || busy.length > 0}
              onClick={() => void discard()}
            >
              Discard
            </Button>
          </>
        }
      >
        <p>
          It stays on this machine, where <code>clara plan list</code> still shows it, but it can no
          longer be applied. Nothing on the board changes.
        </p>
      </Dialog>

      <Dialog
        open={editing !== undefined}
        title={editing === undefined ? '' : `Edit ${itemName(editing.kind, editing.item)}`}
        size="md"
        onClose={() => setEditing(undefined)}
      >
        {editing === undefined ? null : (
          <ItemEditor
            plan={plan}
            editing={editing}
            onSave={(change) => edit(itemName(editing.kind, editing.item), change)}
            onDone={() => setEditing(undefined)}
          />
        )}
      </Dialog>
    </div>
  );
}

interface RowProps {
  plan: Plan;
  open: boolean;
  /** The items whose edits are on their way. */
  busy: readonly string[];
  keep(item: string, kept: boolean): Promise<void>;
  onEdit(editing: Editing): void;
}

/** One item: its box, its ref, its title and facts, the ticket it became, and Edit. */
function ItemRow({
  kind,
  item,
  title,
  facts,
  keepLabel,
  made,
  open,
  busy,
  keep,
  onEdit,
}: RowProps & {
  kind: ItemKind;
  item: Item;
  title: string;
  facts: readonly string[];
  keepLabel: string;
  made?: string | undefined;
}) {
  const name = itemName(kind, item);
  return (
    <div class={item.skip ? 'plan-row plan-row-skipped' : 'plan-row'}>
      {open ? (
        // The label is the box's reach for a finger (app.css); the box keeps its own name.
        <label class="plan-keep-label">
          <input
            type="checkbox"
            class="plan-keep"
            checked={!item.skip}
            disabled={busy.includes(name)}
            aria-label={keepLabel}
            onChange={(event) => void keep(name, event.currentTarget.checked)}
          />
        </label>
      ) : null}
      <span class="plan-ref">{name}</span>
      <span class="plan-text">
        <span class="plan-title">{title}</span>
        {item.skip ? <span class="plan-left-out">left out</span> : null}
        {facts.length > 0 ? <span class="plan-facts">{facts.join(' · ')}</span> : null}
        {made === undefined ? null : (
          <a class="plan-made" href={ticketHref(made)}>
            {made}
          </a>
        )}
      </span>
      {open ? (
        <Button
          size="sm"
          kind="quiet"
          class="plan-edit"
          aria-label={`Edit ${name}`}
          onClick={() => onEdit({ kind, item })}
        >
          Edit
        </Button>
      ) : null}
    </div>
  );
}

/** What a story or an epic says beyond its title, folded away until asked for. */
function More({ description, criteria }: { description: string; criteria: readonly string[] }) {
  if (description === '' && criteria.length === 0) return null;
  return (
    <details class="plan-more">
      <summary>
        {criteria.length > 0
          ? `Description and ${plural(criteria.length, 'criterion', 'criteria')}`
          : 'Description'}
      </summary>
      {description === '' ? null : <p class="plan-description">{description}</p>}
      {criteria.length === 0 ? null : (
        <ul class="plan-criteria">
          {criteria.map((criterion) => (
            <li key={criterion}>{criterion}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

function BranchNode({ branch, ...row }: RowProps & { branch: Branch }) {
  const { plan } = row;
  const made = (ref: string) => plan.applied?.tickets[ref];
  const stories =
    branch.stories.length === 0 ? null : (
      <ul class="plan-tree">
        {branch.stories.map((story) => (
          <li key={story.ref}>
            <ItemRow
              kind="story"
              item={story}
              title={story.title}
              facts={storyFacts(plan, story)}
              keepLabel={`Keep ${story.ref}`}
              made={made(story.ref)}
              {...row}
            />
            <More description={story.description} criteria={story.criteria} />
          </li>
        ))}
      </ul>
    );
  const { epic } = branch;
  if (epic.kind === 'plan') {
    const facts = [
      'epic',
      plural(branch.stories.filter((story) => !story.skip).length, 'story', 'stories'),
      ...(epic.epic.labels.length > 0 ? [epic.epic.labels.join(', ')] : []),
    ];
    return (
      <li class="plan-epic">
        <ItemRow
          kind="epic"
          item={epic.epic}
          title={epic.epic.title}
          facts={facts}
          keepLabel={`Keep ${epic.epic.ref}`}
          made={made(epic.epic.ref)}
          {...row}
        />
        <More description={epic.epic.description} criteria={[]} />
        {stories}
      </li>
    );
  }
  return (
    <li class="plan-epic">
      <div class={row.open ? 'plan-row plan-row-indented' : 'plan-row'}>
        {epic.kind === 'board' ? (
          <>
            <a class="plan-ref" href={ticketHref(epic.id)}>
              {epic.id}
            </a>
            <span class="plan-text">
              <span class="plan-title">{epic.ticket?.title ?? 'Not on the board'}</span>
              <span class="plan-facts">epic on the board</span>
            </span>
          </>
        ) : (
          <span class="plan-text">
            <span class="plan-title">In no epic</span>
          </span>
        )}
      </div>
      {stories}
    </li>
  );
}

/** The fields an item of its kind has, as `plan.edit` takes them. */
function ItemEditor({
  plan,
  editing,
  onSave,
  onDone,
}: {
  plan: Plan;
  editing: Editing;
  onSave(change: Record<string, unknown>): Promise<CallError | undefined>;
  onDone(): void;
}) {
  const { store } = useClara();
  const { kind, item } = editing;
  const [form, setForm] = useState<ItemForm>(() => formOf(kind, item));
  const [error, setError] = useState<CallError>();
  const [busy, setBusy] = useState(false);
  const has = (name: string) => name in form;
  const set = (name: string) => (event: { currentTarget: { value: string } }) => {
    const value = event.currentTarget.value;
    setForm((before) => ({ ...before, [name]: value }));
    setError(undefined);
  };

  const submit = async (event: Event) => {
    event.preventDefault();
    const change = editOf(kind, item, form);
    if (Object.keys(change).length === 0) {
      onDone();
      return;
    }
    setBusy(true);
    const refused = await onSave(change);
    setBusy(false);
    if (refused === undefined) onDone();
    else setError(refused);
  };

  const boardEpics = (store.board.value?.tickets ?? []).filter((card) => card.type === 'epic');
  const epicValue = form.epic ?? '';
  const known =
    epicValue === '' ||
    plan.epics.some((epic) => epic.ref.toLowerCase() === epicValue.toLowerCase()) ||
    boardEpics.some((card) => card.id === epicValue.toUpperCase());
  const change = kind === 'change';
  // A story can sit in a sprint past the ones the plan names, which the tree calls by number.
  const sprintValue = form.sprint ?? '';
  const unnamed = /^[0-9]+$/.test(sprintValue) && Number(sprintValue) > plan.sprints.length;

  return (
    <form class="form" onSubmit={submit} noValidate>
      {error === undefined ? null : (
        <p class="field-message" role="alert">
          {error.message} {error.hint}
        </p>
      )}
      {has('title') ? (
        <Field
          id="plan-item-title"
          label="Title"
          {...(change ? { hint: 'Left empty, the ticket keeps its title.' } : {})}
        >
          <input
            id="plan-item-title"
            class="input"
            type="text"
            maxLength={200}
            autoComplete="off"
            aria-describedby={change ? 'plan-item-title-hint' : undefined}
            value={form.title}
            onInput={set('title')}
          />
        </Field>
      ) : null}
      {has('type') || has('points') || has('priority') ? (
        <div class="form-row">
          {has('type') ? (
            <Field id="plan-item-type" label="Type">
              <select id="plan-item-type" class="select" value={form.type} onChange={set('type')}>
                {STORY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type[0]?.toUpperCase()}
                    {type.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {has('points') ? (
            <Field id="plan-item-points" label="Points">
              <input
                id="plan-item-points"
                class="input"
                type="number"
                min={0}
                max={1000}
                inputMode="decimal"
                value={form.points}
                onInput={set('points')}
              />
            </Field>
          ) : null}
          {has('priority') ? (
            <Field id="plan-item-priority" label="Priority">
              <select
                id="plan-item-priority"
                class="select"
                value={form.priority}
                onChange={set('priority')}
              >
                {PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {priorityLabel(priority)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
      ) : null}
      {has('epic') || has('sprint') ? (
        <div class="form-row">
          <Field id="plan-item-epic" label="Epic">
            <select id="plan-item-epic" class="select" value={epicValue} onChange={set('epic')}>
              <option value="">No epic</option>
              {plan.epics.map((epic) => (
                <option key={epic.ref} value={epic.ref}>
                  {epic.ref} {epic.title}
                  {epic.skip ? ' (left out)' : ''}
                </option>
              ))}
              {boardEpics.map((card) => (
                <option key={card.id} value={card.id}>
                  {card.id} {card.title}
                </option>
              ))}
              {known ? null : <option value={epicValue}>{epicValue} (not found)</option>}
            </select>
          </Field>
          <Field id="plan-item-sprint" label="Sprint">
            <select
              id="plan-item-sprint"
              class="select"
              value={sprintValue}
              onChange={set('sprint')}
            >
              <option value="">No sprint</option>
              {plan.sprints.map((sprint, index) => (
                <option key={sprint.name} value={String(index + 1)}>
                  {sprint.name}
                </option>
              ))}
              {unnamed ? (
                <option value={sprintValue}>{sprintName(plan, Number(sprintValue))}</option>
              ) : null}
            </select>
          </Field>
        </div>
      ) : null}
      {has('depends_on') ? (
        <Field
          id="plan-item-depends"
          label="Waits for"
          hint="Stories in the plan or tickets on the board, separated by commas: S2, GEN-4."
        >
          <input
            id="plan-item-depends"
            class="input"
            type="text"
            autoComplete="off"
            aria-describedby="plan-item-depends-hint"
            value={form.depends_on}
            onInput={set('depends_on')}
          />
        </Field>
      ) : null}
      {has('labels') ? (
        <Field
          id="plan-item-labels"
          label="Labels"
          hint={change ? 'Added to the ticket’s, separated by commas.' : 'Separated by commas.'}
        >
          <input
            id="plan-item-labels"
            class="input"
            type="text"
            autoComplete="off"
            aria-describedby="plan-item-labels-hint"
            value={form.labels}
            onInput={set('labels')}
          />
        </Field>
      ) : null}
      {has('description') ? (
        <Field
          id="plan-item-description"
          label="Description"
          hint={change ? 'Left empty, the ticket keeps its description.' : 'Markdown.'}
        >
          <textarea
            id="plan-item-description"
            class="textarea"
            rows={4}
            aria-describedby="plan-item-description-hint"
            value={form.description}
            onInput={set('description')}
          />
        </Field>
      ) : null}
      {has('criteria') ? (
        <Field
          id="plan-item-criteria"
          label="Acceptance criteria"
          hint={change ? 'Added to the ticket’s, one per line.' : 'One per line.'}
        >
          <textarea
            id="plan-item-criteria"
            class="textarea"
            rows={3}
            aria-describedby="plan-item-criteria-hint"
            value={form.criteria}
            onInput={set('criteria')}
          />
        </Field>
      ) : null}
      {has('reason') ? (
        <Field
          id="plan-item-reason"
          label="Why"
          hint={
            kind === 'obsolete' ? 'Why the idea no longer needs it.' : 'Why the ticket changes.'
          }
        >
          <textarea
            id="plan-item-reason"
            class="textarea"
            rows={2}
            aria-describedby="plan-item-reason-hint"
            value={form.reason}
            onInput={set('reason')}
          />
        </Field>
      ) : null}
      <footer class="dialog-footer form-footer">
        <Button onClick={onDone}>Cancel</Button>
        <Button kind="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </footer>
    </form>
  );
}
