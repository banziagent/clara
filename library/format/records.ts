/** Sprints, releases and agent profiles: the other Markdown files with front matter. */
import {
  AGENT_KEYS,
  agentFrontSchema,
  RELEASE_KEYS,
  releaseFrontSchema,
  SPRINT_KEYS,
  sprintFrontSchema,
} from '../model/schemas.js';
import type { AgentProfile, Release, Sprint } from '../model/types.js';
import { canonicalTimestamp } from '../model/values.js';
import { frontEntries, readFront, writeDocument } from './frontmatter.js';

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
