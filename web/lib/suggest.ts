/**
 * Autocomplete for the filter: what the word under the caret could become, from the query
 * language's own table of fields (docs/QUERY.md) and the names on this board. It only
 * suggests; the board still parses the query and says what is wrong with it.
 */
import { QUERY_FIELDS } from '../../library/query/fields.js';
import type { QueryFieldInfo } from '../../library/query/types.js';
import type { BoardValue } from '../client/types.js';

export interface SuggestContext {
  people: readonly string[];
  /** `agent:<name>` for each agent. */
  agents: readonly string[];
  labels: readonly string[];
  sprints: readonly string[];
  epics: readonly { id: string; title: string }[];
  releases: readonly string[];
}

export interface Suggestion {
  /** What replaces the part being typed. */
  insert: string;
  label: string;
  detail: string;
}

export interface Suggestions {
  /** The span of the text the chosen suggestion replaces. */
  from: number;
  to: number;
  items: Suggestion[];
}

const MOST = 8;
const FIELD = /^([a-z_]+)(<=|>=|:|=|<|>)/i;

function byName(): Map<string, QueryFieldInfo> {
  const names = new Map<string, QueryFieldInfo>();
  for (const info of QUERY_FIELDS) {
    names.set(info.name, info);
    for (const alias of info.aliases) names.set(alias, info);
  }
  return names;
}
const FIELDS = byName();

/** The words a field's value can be, on this board. */
function valuesOf(
  info: QueryFieldInfo,
  context: SuggestContext,
): { value: string; detail: string }[] {
  const fixed = info.values.map((value) => ({ value, detail: '' }));
  switch (info.kind) {
    case 'person':
      return [
        ...fixed,
        ...context.people.map((value) => ({ value, detail: 'person' })),
        { value: 'agent:*', detail: 'any agent' },
        ...context.agents.map((value) => ({ value, detail: 'agent' })),
      ];
    case 'list':
      return context.labels.map((value) => ({ value, detail: 'label' }));
    case 'sprint':
      return [...fixed, ...context.sprints.map((value) => ({ value, detail: 'sprint' }))];
    case 'name':
      return [...fixed, ...context.releases.map((value) => ({ value, detail: 'release' }))];
    case 'ticket':
      return info.name === 'epic'
        ? [...fixed, ...context.epics.map((epic) => ({ value: epic.id, detail: epic.title }))]
        : fixed;
    case 'sort':
      return info.values.flatMap((value) => [
        { value, detail: '' },
        { value: `-${value}`, detail: 'reversed' },
      ]);
    default:
      return fixed;
  }
}

/** What the word ending at `caret` could become, or nothing to suggest. */
export function suggest(
  text: string,
  caret: number,
  context: SuggestContext,
): Suggestions | undefined {
  const before = text.slice(0, caret);
  // Inside a quoted phrase, everything is text.
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return undefined;
  const start = before.search(/\S*$/);
  let word = before.slice(start);
  let from = start;
  if (word.startsWith('-')) {
    word = word.slice(1);
    from++;
  }
  if (word.startsWith('(')) {
    word = word.slice(1);
    from++;
  }

  const field = FIELD.exec(word);
  if (field === null) {
    if (/[^a-z_]/i.test(word)) return undefined;
    const typed = word.toLowerCase();
    const items = QUERY_FIELDS.filter(
      (info) =>
        info.name.startsWith(typed) || info.aliases.some((alias) => alias.startsWith(typed)),
    )
      .slice(0, MOST)
      .map((info) => ({
        insert: `${info.name}:`,
        label: `${info.name}:`,
        detail: info.description,
      }));
    return items.length === 0 ? undefined : { from, to: caret, items };
  }

  const info = FIELDS.get((field[1] ?? '').toLowerCase());
  if (info === undefined) return undefined;
  const rest = word.slice(field[0].length);
  const comma = rest.lastIndexOf(',');
  const typed = rest.slice(comma + 1);
  const valueFrom = from + field[0].length + comma + 1;
  const lower = typed.toLowerCase();
  const seen = new Set<string>();
  const items: Suggestion[] = [];
  for (const { value, detail } of valuesOf(info, context)) {
    if (seen.has(value) || !value.toLowerCase().startsWith(lower) || value === typed) continue;
    seen.add(value);
    items.push({ insert: value, label: value, detail });
    if (items.length === MOST) break;
  }
  return items.length === 0 ? undefined : { from: valueFrom, to: caret, items };
}

/** The text and caret after choosing a suggestion. */
export function applySuggestion(
  text: string,
  found: Suggestions,
  item: Suggestion,
): { text: string; caret: number } {
  const after = text.slice(found.to);
  // A field name waits for its value; a finished value is followed by a space.
  const space = item.insert.endsWith(':') || after.startsWith(' ') ? '' : ' ';
  const next = `${text.slice(0, found.from)}${item.insert}${space}${after}`;
  return { text: next, caret: found.from + item.insert.length + space.length };
}

/**
 * True while the last word is a field still waiting for its value, as in `assignee:`. The
 * filter holds such a query back rather than have the board say it is unfinished.
 */
export function awaitsValue(text: string): boolean {
  const word = /\S*$/.exec(text)?.[0] ?? '';
  return /^-?\(?[a-z_]+(?:<=|>=|:|=|<|>)$/i.test(word);
}

/**
 * The board as the filter offers it: the board's people and agents, whoever holds a ticket or
 * is here, every label in use, and the sprints, epics and releases.
 */
export function contextOf(board: BoardValue | undefined, me: string | undefined): SuggestContext {
  const people = new Set(board?.config.people ?? []);
  const agents = new Set((board?.agents ?? []).map((agent) => `agent:${agent.name}`));
  const add = (actor: string | undefined) => {
    if (actor === undefined) return;
    if (actor.startsWith('agent:')) agents.add(actor);
    else people.add(actor);
  };
  add(me);
  const labels = new Set<string>();
  const epics: { id: string; title: string }[] = [];
  for (const card of board?.tickets ?? []) {
    add(card.assignee);
    for (const label of card.labels) labels.add(label);
    if (card.type === 'epic') epics.push({ id: card.id, title: card.title });
  }
  const sorted = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));
  return {
    people: sorted(people),
    agents: sorted(agents),
    labels: sorted(labels),
    sprints: (board?.sprints ?? []).map((sprint) => sprint.id),
    epics,
    releases: (board?.releases ?? []).map((release) => release.id),
  };
}
