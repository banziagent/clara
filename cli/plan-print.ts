/**
 * A plan as a person reviews it in the terminal (D10, D-120): what it builds, the suggested
 * sprints, then each epic with its stories as a tree, every story with its size, its sprint,
 * the ticket it is part of, what it waits for and its criteria; then the changes to tickets on the board, the tickets it
 * would archive, the risks and questions, what still stops it from being applied, and what to
 * do next. An agent wrote all of it: `out` shows it, and nothing here obeys it.
 */
import type { Plan, PlanStory } from '../library/model/plan.js';
import type { PlanApplied, PlanShown, PlanSummary } from '../library/ops/plan.js';
import type { Paint } from './colour.js';
import { heading, indent, type Printer, plural, table, when } from './print.js';

const STATUS_WORDS: Record<Plan['status'], string> = {
  review: 'waiting for review',
  applied: 'applied',
  discarded: 'discarded',
};

function statusWord(p: Paint, status: Plan['status']): string {
  if (status === 'review') return p.yellow(STATUS_WORDS.review);
  return status === 'applied' ? p.green(STATUS_WORDS.applied) : p.dim(STATUS_WORDS.discarded);
}

/** `S3`, or `GEN-4 Add the sign-in form` for a ticket already on the board. */
function pointerName(shown: PlanShown, pointer: string): string {
  const ticket = shown.tickets[pointer.toUpperCase()];
  return ticket === undefined ? pointer : `${pointer.toUpperCase()} ${ticket.title}`;
}

function storyLines(p: Paint, shown: PlanShown, story: PlanStory, depth: string): string[] {
  const facts = [
    story.points === undefined ? p.yellow('no size') : plural(story.points, 'pt'),
    ...(story.type === 'story' ? [] : [story.type]),
    ...(story.priority === 'p2' ? [] : [story.priority]),
    ...(story.sprint === undefined ? [] : [`sprint ${story.sprint}`]),
    ...(story.labels.length === 0 ? [] : [story.labels.join(', ')]),
  ];
  const title = story.skip ? p.dim(`${story.title} (left out)`) : story.title;
  const lines = [`${depth}${p.bold(story.ref)}  ${title}  ${p.dim(facts.join(' · '))}`];
  if (story.skip) return lines;
  const under = `${depth}    `;
  if (story.parent !== undefined) {
    lines.push(`${under}${p.dim('part of')} ${pointerName(shown, story.parent)}`);
  }
  if (story.depends_on.length > 0) {
    lines.push(
      `${under}${p.dim('waits for')} ${story.depends_on.map((each) => pointerName(shown, each)).join(', ')}`,
    );
  }
  for (const criterion of story.criteria) lines.push(`${under}${p.dim('-')} ${criterion}`);
  if (story.criteria.length === 0) lines.push(`${under}${p.yellow('no acceptance criteria')}`);
  return lines;
}

/** The whole plan, as `clara plan show` and `clara plan` print it. */
export function planLines(printer: Printer, shown: PlanShown, quiet = false): string[] {
  const p = printer.paint;
  const { plan, problems } = shown;
  const lines = [
    `${p.bold('Plan')} ${plan.id}  ${statusWord(p, plan.status)}`,
    p.dim(
      `Proposed by ${plan.by}, ${when(plan.created)}${plan.run === undefined ? '' : `, in run ${plan.run}`}`,
    ),
    '',
    ...plan.summary.trim().split('\n'),
  ];

  if (plan.sprints.length > 0) {
    lines.push('', heading(p, 'Sprints'));
    plan.sprints.forEach((sprint, index) => {
      const count = plan.stories.filter((story) => story.sprint === index + 1 && !story.skip);
      const goal = sprint.goal === undefined || sprint.goal === '' ? '' : ` · ${sprint.goal}`;
      lines.push(
        count.length === 0
          ? `  ${p.dim(`${index + 1}  ${sprint.name}  no stories, so applying leaves it out`)}`
          : `  ${p.bold(String(index + 1))}  ${sprint.name}  ${p.dim(`${plural(count.length, 'story', 'stories')}${goal}`)}`,
      );
    });
  }

  // Epics of the plan, then epics on the board the plan adds to, then stories under none.
  const groups: { title: string; stories: PlanStory[] }[] = [];
  for (const epic of plan.epics) {
    const title = epic.skip ? p.dim(`${epic.title} (left out)`) : epic.title;
    const labels = epic.labels.length === 0 ? '' : `  ${p.dim(epic.labels.join(', '))}`;
    groups.push({
      title: `${p.bold(epic.ref)}  ${title}${labels}`,
      stories: plan.stories.filter((story) => story.epic?.toLowerCase() === epic.ref.toLowerCase()),
    });
  }
  const placed = new Set(groups.flatMap((group) => group.stories));
  const onBoard = new Map<string, PlanStory[]>();
  const loose: PlanStory[] = [];
  for (const story of plan.stories) {
    if (placed.has(story)) continue;
    if (story.epic === undefined) loose.push(story);
    else {
      const key = story.epic.toUpperCase();
      onBoard.set(key, [...(onBoard.get(key) ?? []), story]);
    }
  }
  for (const [id, stories] of onBoard) {
    groups.push({
      title: `${p.bold(id)}  ${shown.tickets[id]?.title ?? ''}  ${p.dim('on the board')}`,
      stories,
    });
  }
  if (loose.length > 0) groups.push({ title: p.dim('Under no epic'), stories: loose });
  if (groups.length > 0) {
    const kept = plan.stories.filter((story) => !story.skip);
    const points = kept.reduce((sum, story) => sum + (story.points ?? 0), 0);
    lines.push(
      '',
      `${heading(p, 'Epics and stories')} ${p.dim(`${plural(kept.length, 'story', 'stories')}, ${plural(points, 'point')}`)}`,
    );
    for (const group of groups) {
      lines.push(`  ${group.title}`);
      for (const story of group.stories) lines.push(...storyLines(p, shown, story, '    '));
    }
  }

  if (plan.changes.length > 0) {
    lines.push('', heading(p, 'Changes to tickets on the board', plan.changes.length));
    for (const change of plan.changes) {
      const what = [
        ...(change.title === undefined ? [] : [`title "${change.title}"`]),
        ...(change.description === undefined ? [] : ['a new description']),
        ...(change.points === undefined ? [] : [plural(change.points, 'point')]),
        ...(change.labels.length === 0 ? [] : [`labels ${change.labels.join(', ')}`]),
        ...(change.criteria.length === 0
          ? []
          : [plural(change.criteria.length, 'criterion', 'criteria')]),
      ];
      const name = pointerName(shown, change.id);
      lines.push(
        change.skip
          ? `  ${p.dim(`${name} (left out)`)}`
          : `  ${p.bold(name)}  ${what.length === 0 ? p.yellow('changes nothing') : what.join(', ')}`,
      );
      if (!change.skip) {
        lines.push(`      ${p.dim(change.reason)}`);
        for (const criterion of change.criteria) lines.push(`      ${p.dim('+')} ${criterion}`);
      }
    }
  }

  if (plan.obsolete.length > 0) {
    lines.push('', heading(p, 'Archived, as the idea no longer needs them', plan.obsolete.length));
    for (const item of plan.obsolete) {
      const name = pointerName(shown, item.id);
      lines.push(item.skip ? `  ${p.dim(`${name} (left out)`)}` : `  ${p.bold(name)}`);
      if (!item.skip) lines.push(`      ${p.dim(item.reason)}`);
    }
  }

  if (plan.risks.length > 0) {
    lines.push('', heading(p, 'Risks'), ...plan.risks.map((risk) => `  - ${risk}`));
  }
  if (plan.questions.length > 0) {
    lines.push(
      '',
      heading(p, 'Questions for you'),
      ...plan.questions.map((question) => `  - ${question}`),
    );
  }

  if (problems.length > 0) {
    lines.push(
      '',
      p.yellow(
        `${problems.length === 1 ? 'One thing stops' : `${problems.length} things stop`} it from being applied:`,
      ),
      ...problems.map((problem) => `  - ${problem}`),
    );
  }
  if (!quiet) lines.push(...nextLines(p, plan, problems.length > 0));
  return lines;
}

function nextLines(p: Paint, plan: Plan, blocked: boolean): string[] {
  if (plan.status === 'applied') {
    const made = Object.values(plan.applied?.tickets ?? {});
    return [
      '',
      p.dim(
        `Applied ${when(plan.applied?.ts)} by ${plan.applied?.by ?? 'someone'}${made.length === 0 ? '' : `: ${made[0]}${made.length > 1 ? ` to ${made.at(-1)}` : ''}`}.`,
      ),
    ];
  }
  if (plan.status === 'discarded')
    return ['', p.dim('Discarded. `clara plan` proposes a new one.')];
  const first = plan.stories.find((story) => !story.skip)?.ref ?? plan.epics[0]?.ref ?? 'S1';
  return [
    '',
    heading(p, 'Next'),
    `  clara plan edit ${first} --points 3  ${p.dim('change an item; --skip leaves it out')}`,
    blocked
      ? `  clara plan apply  ${p.dim('once nothing stops it')}`
      : `  clara plan apply  ${p.dim('puts it on the board in one commit')}`,
    `  clara plan discard  ${p.dim('sets it aside')}`,
    `  clara serve  ${p.dim('does all of this in the browser, beside the idea')}`,
  ];
}

/** `clara plan list`. */
export function planListLines(printer: Printer, plans: readonly PlanSummary[]): string[] {
  const p = printer.paint;
  return table(
    plans.map((plan) => [
      statusWord(p, plan.status),
      p.bold(plan.id),
      p.dim(when(plan.created)),
      plan.by,
      [
        ...(plan.epics > 0 ? [plural(plan.epics, 'epic')] : []),
        plural(plan.stories, 'story', 'stories'),
        ...(plan.changes > 0 ? [plural(plan.changes, 'change')] : []),
        ...(plan.obsolete > 0 ? [`${plan.obsolete} obsolete`] : []),
      ].join(', '),
      plan.summary.split('\n')[0] ?? '',
    ]),
    printer.columns,
    5,
  );
}

/** `clara plan apply`: what it put on the board. */
export function appliedLines(printer: Printer, applied: PlanApplied, quiet: boolean): string[] {
  const p = printer.paint;
  const { created, changed, archived, sprints, plan } = applied;
  const refs = plan.applied?.tickets ?? {};
  const epics = plan.epics.filter((epic) => refs[epic.ref] !== undefined).length;
  const stories = created.length - epics;
  const parts = [
    ...(created.length === 0
      ? []
      : [
          `created ${[...(epics > 0 ? [plural(epics, 'epic')] : []), ...(stories > 0 ? [plural(stories, 'story', 'stories')] : [])].join(' and ')} (${created[0]}${created.length > 1 ? ` to ${created.at(-1)}` : ''})`,
        ]),
    ...(sprints.length === 0
      ? []
      : [`in ${plural(sprints.length, 'sprint')} (${sprints.join(', ')})`]),
    ...(changed.length === 0 ? [] : [`changed ${changed.join(', ')}`]),
    ...(archived.length === 0 ? [] : [`archived ${archived.join(', ')}`]),
  ];
  const lines = [
    parts.length === 0
      ? 'Applied the plan; everything in it was left out, so the board is as it was.'
      : `Applied the plan: ${parts.join('; ')}.`,
  ];
  if (!quiet && created.length > 0) {
    lines.push(
      p.dim('See them with clara board. clara work --max 3 starts agents on what is ready.'),
      p.dim('clara undo takes it all back, as one change.'),
    );
  }
  return lines;
}

/** `clara plan edit`: one line for the change, and what is left in the way. */
export function editedLines(printer: Printer, shown: PlanShown, item: string): string[] {
  const p = printer.paint;
  const lines = [`Changed ${item} in the plan ${shown.plan.id}.`];
  if (shown.problems.length === 0) {
    lines.push(p.dim('Nothing stops it from being applied: clara plan apply.'));
  } else {
    lines.push(
      p.yellow(
        `${shown.problems.length === 1 ? 'One thing still stops' : `${shown.problems.length} things still stop`} it from being applied:`,
      ),
      ...shown.problems.flatMap((problem) => indent(`- ${problem}`)),
    );
  }
  return lines;
}
