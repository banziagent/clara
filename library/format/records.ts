/** Sprints, releases and agent profiles: the other Markdown files with front matter. */
import {
  AGENT_KEYS,
  agentFrontSchema,
  NOTE_KEYS,
  noteFrontSchema,
  RELEASE_KEYS,
  releaseFrontSchema,
  SPRINT_KEYS,
  sprintFrontSchema,
} from '../model/schemas.js';
import type { AgentProfile, Note, NoteKind, Release, Sprint } from '../model/types.js';
import { canonicalTimestamp } from '../model/values.js';
import {
  frontEntries,
  normalizeText,
  readFront,
  splitDocument,
  writeDocument,
} from './frontmatter.js';

function stamp(text: string): string {
  return canonicalTimestamp(text) as string;
}

/** `sprints/S3.md` */
export function parseSprint(text: string): Sprint {
  const { front, extra, body } = readFront(text, sprintFrontSchema, {
    what: 'sprint',
    keys: SPRINT_KEYS,
  });
  const sprint: Sprint = {
    id: front.id,
    name: front.name,
    status: front.status,
    created: stamp(front.created),
    body,
  };
  if (front.goal !== undefined) sprint.goal = front.goal;
  if (front.start !== undefined) sprint.start = front.start;
  if (front.end !== undefined) sprint.end = front.end;
  if (front.started !== undefined) sprint.started = stamp(front.started);
  if (front.closed !== undefined) sprint.closed = stamp(front.closed);
  if (front.commitment !== undefined) sprint.commitment = front.commitment;
  if (front.result !== undefined) sprint.result = front.result;
  if (extra) sprint.extra = extra;
  return sprint;
}

export function serializeSprint(sprint: Sprint): string {
  return writeDocument(frontEntries(SPRINT_KEYS, { ...sprint }, sprint.extra), sprint.body);
}

/** `releases/v0.2.0.md` */
export function parseRelease(text: string): Release {
  const { front, extra, body } = readFront(text, releaseFrontSchema, {
    what: 'release',
    keys: RELEASE_KEYS,
  });
  const release: Release = {
    id: front.id,
    status: front.status,
    created: stamp(front.created),
    body,
  };
  if (front.name !== undefined) release.name = front.name;
  if (front.date !== undefined) release.date = front.date;
  if (front.released !== undefined) release.released = stamp(front.released);
  if (extra) release.extra = extra;
  return release;
}

export function serializeRelease(release: Release): string {
  return writeDocument(frontEntries(RELEASE_KEYS, { ...release }, release.extra), release.body);
}

/** `agents/claude.md` */
export function parseAgent(text: string): AgentProfile {
  const { front, extra, body } = readFront(text, agentFrontSchema, {
    what: 'agent profile',
    keys: AGENT_KEYS,
    keepNull: ['model'],
  });
  const agent: AgentProfile = { ...front, body };
  if (extra) agent.extra = extra;
  return agent;
}

export function serializeAgent(agent: AgentProfile): string {
  return writeDocument(frontEntries(AGENT_KEYS, { ...agent }, agent.extra), agent.body);
}

/**
 * The title a note written by hand goes by: its first top-level heading, or else its name
 * with the dashes read as spaces.
 */
export function plainTitle(body: string, name: string): string {
  const heading = /^# +(.+?)[ \t#]*$/m.exec(body)?.[1]?.trim();
  if (heading !== undefined && heading !== '') return [...heading].slice(0, 200).join('');
  const words = name.replace(/[-_.]+/g, ' ').trim();
  return words === '' ? name : `${words[0]?.toUpperCase()}${words.slice(1)}`;
}

/**
 * `playbooks/<name>.md` or `docs/decisions/<name>.md`. A file with no front matter is a note a
 * person wrote by hand: accepted, about nothing in particular, titled by its first heading.
 */
export function parseNote(text: string, kind: NoteKind, name: string): Note {
  if (splitDocument(text) === undefined) {
    const body = normalizeText(text).trim();
    return {
      kind,
      name,
      title: plainTitle(body, name),
      status: 'accepted',
      labels: [],
      tickets: [],
      files: [],
      body,
    };
  }
  const { front, extra, body } = readFront(text, noteFrontSchema, {
    what: kind,
    keys: NOTE_KEYS,
  });
  const note: Note = { kind, name, ...front, body };
  if (front.created !== undefined) note.created = stamp(front.created);
  if (front.accepted !== undefined) note.accepted = stamp(front.accepted);
  if (extra) note.extra = extra;
  return note;
}

export function serializeNote(note: Note): string {
  // Empty lists are left out, as for a ticket: a note about nothing in particular says nothing.
  const front = {
    ...note,
    labels: note.labels.length > 0 ? note.labels : undefined,
    tickets: note.tickets.length > 0 ? note.tickets : undefined,
    files: note.files.length > 0 ? note.files : undefined,
  };
  return writeDocument(frontEntries(NOTE_KEYS, front, note.extra), note.body);
}
