/**
 * How far a project's work has moved: one bar with a segment per status, in the order work
 * flows, and the count of each beside a dot of its colour, so the counts never rest on colour
 * alone. Shared by the projects page and a project's home.
 */
import { plural } from '../lib/format.js';

export type TicketCounts = Record<
  'backlog' | 'todo' | 'in_progress' | 'blocked' | 'in_review' | 'done',
  number
>;

/** The work in the order it flows, each a segment of the bar. */
const FLOW = [
  { status: 'todo', label: 'to do', tone: 'todo' },
  { status: 'in_progress', label: 'in progress', tone: 'progress' },
  { status: 'blocked', label: 'blocked', tone: 'blocked' },
  { status: 'in_review', label: 'in review', tone: 'review' },
  { status: 'done', label: 'done', tone: 'done' },
] as const;

export function FlowBar({ tickets }: { tickets: TicketCounts }) {
  const shown = FLOW.filter((step) => tickets[step.status] > 0);
  const total = shown.reduce((sum, step) => sum + tickets[step.status], 0);
  const backlog = tickets.backlog;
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
            style={{ flexGrow: tickets[step.status] }}
          />
        ))}
      </div>
      <ul class="projects-counts">
        {shown.map((step) => (
          <li key={step.status} class="projects-count">
            <span class={`projects-dot projects-tone-${step.tone}`} aria-hidden="true" />
            {tickets[step.status]} {step.label}
          </li>
        ))}
        {backlog === 0 ? null : <li class="projects-count">{backlog} in the backlog</li>}
      </ul>
    </div>
  );
}
