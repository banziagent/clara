/**
 * Sprints and releases (rule 11). People and the agents working with them plan (D-157); anyone may read a plan.
 */
import { z } from 'zod';
import { actorLink } from '../brain/conversation.js';
import { fail } from '../errors.js';
import { setSection } from '../format/body.js';
import { sprintDays } from '../insights/burndown.js';
import { activeSprintOf } from '../model/board.js';
import { sprintNumber } from '../model/ids.js';
import { dateSchema, noteSchema, slugSchema, titleSchema, whySchema } from '../model/schemas.js';
import type { Release, Sprint, Ticket } from '../model/types.js';
import { compareRank } from '../rules/rank.js';
import {
  checkSprintClose,
  checkSprintStart,
  REPORT_TITLE,
  sprintCommitment,
  sprintReport,
  sprintResult,
  sprintTickets,
} from '../rules/sprints.js';
import { captureNote } from './brain.js';
import { releaseOut, sprintIn, sprintOut, ticketOut } from './common.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

const sprintResultOut = z.object({ sprint: sprintOut });

function checkWindow(start: string | undefined, end: string | undefined): void {
  if (start !== undefined && end !== undefined && end < start) {
    throw fail(
      'INVALID_INPUT',
      `The sprint ends (${end}) before it starts (${start}).`,
      'Swap the dates, or leave one out.',
    );
  }
}

function sprintOrActive(tx: Transaction, input: string | undefined): Sprint {
  if (input !== undefined) return tx.sprint(input);
  const active = activeSprintOf(tx.sprints().values());
  if (active) return active;
  throw fail(
    'NOT_FOUND',
    'No sprint is active.',
    'Name one, or start one with `clara sprint start <id>`. `clara sprint list` shows them all.',
  );
}

/** `- [[GEN-3]] Add sign-in (3)`: a ticket in a meeting note, linked. */
function linked(ticket: Ticket): string {
  const points = ticket.points === undefined ? '' : ` (${ticket.points})`;
  return `- [[${ticket.id}]] ${ticket.title}${points}`;
}

/**
 * The planning note a sprint leaves in the brain when it starts (D-171): its goal and what it
 * committed to, in `meetings/`, for the retro and every chat in the sprint to find.
 */
async function planningNote(tx: Transaction, sprint: Sprint, members: Ticket[]): Promise<void> {
  if (tx.config.brain?.remember === false) return;
  const points = members.reduce((sum, ticket) => sum + (ticket.points ?? 0), 0);
  const text = [
    `${sprint.id} started on ${tx.today}, by ${actorLink(tx.actor)}.`,
    ...(sprint.goal === undefined ? [] : ['', `**Goal:** ${sprint.goal}`]),
    '',
    `Committed to ${members.length} ${members.length === 1 ? 'ticket' : 'tickets'} and ${points} ${points === 1 ? 'point' : 'points'}:`,
    '',
    ...(members.length === 0 ? ['- Nothing yet.'] : members.map(linked)),
    '',
    '## Notes',
    '',
    'What was said in planning: the risks, what was left out and why.',
  ].join('\n');
  await captureNote(tx, {
    kind: 'meeting',
    title: `${sprint.name} planning`,
    type: 'planning',
    people: [],
    tickets: members.slice(0, 100).map((ticket) => ticket.id),
    text,
  });
}

/** The retro note a sprint leaves when it closes: the numbers, and room for what people say. */
async function retroNote(tx: Transaction, sprint: Sprint, report: string, members: Ticket[]) {
  if (tx.config.brain?.remember === false) return;
  const text = [
    report.replace(/^- ([A-Z][A-Z0-9]*-\d+) /gm, '- [[$1]] '),
    '',
    '## What went well',
    '',
    '## What to change',
    '',
  ].join('\n');
  await captureNote(tx, {
    kind: 'meeting',
    title: `${sprint.name} retro`,
    type: 'retro',
    people: [],
    tickets: members.slice(0, 100).map((ticket) => ticket.id),
    text,
  });
}

function bySprintNumber(a: Sprint, b: Sprint): number {
  return sprintNumber(a.id) - sprintNumber(b.id);
}

// -----------------------------------------------------------------------------------------
// Sprints
// -----------------------------------------------------------------------------------------

export const sprintCreate = defineOperation({
  name: 'sprint.create',
  title: 'Plan a sprint',
  description:
    'Adds a planned sprint with the next free number. Add tickets with `clara edit <id> --sprint`.',
  input: z.strictObject({
    name: titleSchema.optional(),
    goal: noteSchema.trim().optional(),
    start: dateSchema.optional(),
    end: dateSchema.optional(),
  }),
  output: sprintResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    checkWindow(input.start, input.end);
    const id = await tx.nextSprintId();
    const sprint: Sprint = {
      id,
      name: input.name ?? `Sprint ${sprintNumber(id)}`,
      status: 'planned',
      created: tx.ts,
      body: '',
    };
    if (input.goal !== undefined && input.goal !== '') sprint.goal = input.goal;
    if (input.start !== undefined) sprint.start = input.start;
    if (input.end !== undefined) sprint.end = input.end;
    tx.saveSprint(sprint);
    tx.emit('sprint_created', { data: { sprint: id, name: sprint.name } });
    return { sprint };
  },
});

export const sprintUpdate = defineOperation({
  name: 'sprint.update',
  title: 'Edit a sprint',
  description:
    "Changes a sprint's name, goal or dates. `null` clears the goal or a date. The event records the old and new name, goal and dates, and `why`, the reason given.",
  input: z.strictObject({
    id: sprintIn,
    name: titleSchema.optional(),
    goal: noteSchema.trim().nullable().optional(),
    start: dateSchema.nullable().optional(),
    end: dateSchema.nullable().optional(),
    notes: z.string().max(100_000).optional(),
    why: whySchema.optional(),
  }),
  output: sprintResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    const sprint = tx.sprint(input.id);
    const next: Sprint = { ...sprint };
    if (input.name !== undefined) next.name = input.name;
    for (const key of ['goal', 'start', 'end'] as const) {
      const value = input[key];
      if (value === undefined) continue;
      if (value === null || value === '') delete next[key];
      else next[key] = value;
    }
    if (input.notes !== undefined) next.body = input.notes;
    checkWindow(next.start, next.end);
    const fields = (['name', 'goal', 'start', 'end', 'body'] as const).filter(
      (key) => next[key] !== sprint[key],
    );
    if (fields.length === 0) return { sprint };
    tx.saveSprint(next);
    const data: Record<string, unknown> = { sprint: sprint.id, fields };
    const kept = (['name', 'goal', 'start', 'end'] as const).filter((key) => fields.includes(key));
    if (kept.length > 0) {
      data.from = Object.fromEntries(kept.map((key) => [key, sprint[key] ?? null]));
      data.to = Object.fromEntries(kept.map((key) => [key, next[key] ?? null]));
    }
    if (input.why !== undefined) data.why = input.why;
    tx.emit('sprint_updated', { data });
    return { sprint: next };
  },
});

export const sprintStart = defineOperation({
  name: 'sprint.start',
  title: 'Start a sprint',
  description:
    'Makes a planned sprint the active one and records its commitment: the open tickets and points in it right now. Only one sprint is active at a time. A planning note with the goal and the commitment goes to `meetings/` in the brain, unless `brain.remember` is false.',
  input: z.strictObject({ id: sprintIn }),
  output: sprintResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const sprint = tx.sprint(input.id);
    checkSprintStart(sprint, tx.sprints().values());
    tx.warnUnreadable();
    const members = sprintTickets(sprint.id, tx.liveTickets().values());
    const commitment = sprintCommitment(members);
    const next = tx.saveSprint({
      ...sprint,
      status: 'active',
      start: sprint.start ?? tx.today,
      started: tx.ts,
      commitment,
    });
    if (commitment.tickets.length === 0) tx.warn(`${sprint.id} starts with no open tickets in it.`);
    await planningNote(
      tx,
      next,
      members.filter((ticket) => commitment.tickets.includes(ticket.id)),
    );
    tx.emit('sprint_started', {
      data: {
        sprint: sprint.id,
        tickets: commitment.tickets,
        total_points: commitment.points,
      },
    });
    return { sprint: next };
  },
});

export const sprintClose = defineOperation({
  name: 'sprint.close',
  title: 'Close the active sprint',
  description:
    'Ends the active sprint: records what was done, writes a short report into the sprint, and takes unfinished tickets out of it, or carries them into a planned sprint. Their status does not change. A retro note with the numbers, and room for what went well and what to change, goes to `meetings/` in the brain, unless `brain.remember` is false.',
  input: z.strictObject({ id: sprintIn.optional(), into: sprintIn.optional() }),
  output: sprintResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: false,
  async run(tx, input) {
    const sprint = sprintOrActive(tx, input.id);
    checkSprintClose(sprint);
    let into: string | undefined;
    if (input.into !== undefined) {
      const target = tx.sprint(input.into);
      if (target.status !== 'planned') {
        throw fail(
          'SPRINT_STATUS',
          `${target.id} is ${target.status}; unfinished work can only move into a planned sprint.`,
          'Create one with `clara sprint create`, or leave `into` out to return the work to the backlog.',
          { sprint: target.id, status: target.status },
        );
      }
      into = target.id;
    }
    tx.warnUnreadable();
    const members = sprintTickets(sprint.id, tx.liveTickets().values());
    const result = sprintResult(members);
    for (const ticket of members) {
      if (ticket.status === 'done') continue;
      const next: Ticket = { ...ticket };
      if (into === undefined) delete next.sprint;
      else next.sprint = into;
      tx.saveTicket(next);
    }
    // The report is the sprint digest; a board that turned `automations.sprint_digest` off
    // keeps the sprint's file as its people wrote it. The result is recorded either way.
    const report = sprintReport(sprint, members, tx.today, into);
    const body = tx.config.automations.sprint_digest
      ? setSection(sprint.body, REPORT_TITLE, report)
      : sprint.body;
    const next = tx.saveSprint({
      ...sprint,
      status: 'closed',
      end: sprint.end ?? tx.today,
      closed: tx.ts,
      result,
      body,
    });
    const data: Record<string, unknown> = {
      sprint: sprint.id,
      done: result.done,
      returned: result.returned,
      total_points: result.points,
    };
    if (into !== undefined) data.into = into;
    await retroNote(tx, next, report, members);
    tx.emit('sprint_closed', { data });
    return { sprint: next };
  },
});

export const sprintList = defineOperation({
  name: 'sprint.list',
  title: 'List sprints',
  description:
    'Every sprint, oldest first, with how many tickets each holds and how many are done.',
  input: z.strictObject({}),
  output: z.object({
    sprints: z.array(
      sprintOut.extend({ tickets: z.number(), done: z.number(), points: z.number() }),
    ),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  run(tx) {
    tx.warnUnreadable(true);
    const live = [...tx.liveTickets().values(), ...tx.archivedTickets().values()];
    const sprints = [...tx.sprints().values()].sort(bySprintNumber).map((sprint) => {
      const members = sprintTickets(sprint.id, live);
      const done = members.filter((ticket) => ticket.status === 'done');
      return {
        ...sprint,
        tickets: members.length,
        done: done.length,
        points: members.reduce((sum, ticket) => sum + (ticket.points ?? 0), 0),
      };
    });
    return { sprints };
  },
});

export const sprintShow = defineOperation({
  name: 'sprint.show',
  title: 'Show a sprint',
  description: 'A sprint and its tickets in board order. Without an id, the active sprint.',
  input: z.strictObject({ id: sprintIn.optional() }),
  output: z.object({
    sprint: sprintOut,
    tickets: z.array(ticketOut),
    done: z.number(),
    points: z.number(),
    points_done: z.number(),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  run(tx, input) {
    const sprint = sprintOrActive(tx, input.id);
    tx.warnUnreadable(true);
    const pool = [...tx.liveTickets().values(), ...tx.archivedTickets().values()];
    const tickets = sprintTickets(sprint.id, pool).sort(compareRank);
    const done = tickets.filter((ticket) => ticket.status === 'done');
    const sum = (list: Ticket[]) => list.reduce((total, ticket) => total + (ticket.points ?? 0), 0);
    return {
      sprint,
      tickets,
      done: done.length,
      points: sum(tickets),
      points_done: sum(done),
    };
  },
});

const sprintDayOut = z.object({
  date: z.string(),
  tickets: z.number(),
  points: z.number(),
  tickets_done: z.number(),
  points_done: z.number(),
});

export const sprintBurndown = defineOperation({
  name: 'sprint.burndown',
  title: 'Chart a sprint day by day',
  description:
    'A sprint day by day, read from the log: the tickets and points in it at the end of each day, and how many of them were done, for its burndown and burnup. Days are UTC dates, from the start to today or to the day it closed; a planned sprint has none. Without an id, the active sprint.',
  input: z.strictObject({ id: sprintIn.optional() }),
  output: z.object({ sprint: sprintOut, days: z.array(sprintDayOut) }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const sprint = sprintOrActive(tx, input.id);
    return { sprint, days: sprintDays(sprint, await tx.allEvents(), tx.now) };
  },
});

// -----------------------------------------------------------------------------------------
// Releases
// -----------------------------------------------------------------------------------------

const releaseResultOut = z.object({ release: releaseOut });

export const releaseCreate = defineOperation({
  name: 'release.create',
  title: 'Plan a release',
  description:
    'Adds a planned release, such as `v0.3.0`. Tickets join it with `clara edit <id> --release`.',
  input: z.strictObject({
    id: slugSchema,
    name: titleSchema.optional(),
    date: dateSchema.optional(),
  }),
  output: releaseResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    if (tx.releases().has(input.id)) {
      throw fail(
        'ALREADY_EXISTS',
        `There is a release ${input.id} already.`,
        'Pick another name, or edit that one.',
        { release: input.id },
      );
    }
    const release: Release = { id: input.id, status: 'planned', created: tx.ts, body: '' };
    if (input.name !== undefined) release.name = input.name;
    if (input.date !== undefined) release.date = input.date;
    tx.saveRelease(release);
    tx.emit('release_created', { data: { release: release.id } });
    return { release };
  },
});

export const releaseShip = defineOperation({
  name: 'release.ship',
  title: 'Ship a release',
  description:
    'Marks a release as released today and writes its changelog from the done tickets in it. Unfinished tickets stay in it, with a warning.',
  input: z.strictObject({ id: slugSchema }),
  output: releaseResultOut,
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    const release = tx.releases().get(input.id);
    if (release === undefined) {
      throw fail(
        'NOT_FOUND',
        `There is no release ${input.id}.`,
        '`clara release list` shows them.',
        {
          release: input.id,
        },
      );
    }
    if (release.status === 'released') {
      throw fail(
        'INVALID_INPUT',
        `${release.id} shipped on ${String(release.released).slice(0, 10)}.`,
        'Plan the next release with `clara release create`.',
      );
    }
    tx.warnUnreadable(true);
    const pool = [...tx.liveTickets().values(), ...tx.archivedTickets().values()]
      .filter((ticket) => ticket.release === release.id)
      .sort(compareRank);
    const done = pool.filter((ticket) => ticket.status === 'done');
    const open = pool.filter((ticket) => ticket.status !== 'done');
    if (open.length > 0) {
      tx.warn(
        `${open.length} ticket(s) in ${release.id} are not done: ${open.map((t) => t.id).join(', ')}.`,
      );
    }
    const lines = done.map((ticket) => `- ${ticket.id} ${ticket.title} (${ticket.type})`);
    const changelog =
      lines.length === 0
        ? `Released on ${tx.today}.`
        : [`Released on ${tx.today}.`, '', ...lines].join('\n');
    const next = tx.saveRelease({
      ...release,
      status: 'released',
      released: tx.ts,
      body: setSection(release.body, 'Changelog', changelog),
    });
    tx.emit('release_shipped', {
      data: { release: release.id, tickets: done.map((ticket) => ticket.id) },
    });
    return { release: next };
  },
});

export const releaseList = defineOperation({
  name: 'release.list',
  title: 'List releases',
  description: 'Every release with how many tickets it holds and how many are done.',
  input: z.strictObject({}),
  output: z.object({
    releases: z.array(releaseOut.extend({ tickets: z.number(), done: z.number() })),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  run(tx) {
    tx.warnUnreadable(true);
    const pool = [...tx.liveTickets().values(), ...tx.archivedTickets().values()];
    const releases = [...tx.releases().values()]
      .sort((a, b) =>
        a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1,
      )
      .map((release) => {
        const members = pool.filter((ticket) => ticket.release === release.id);
        return {
          ...release,
          tickets: members.length,
          done: members.filter((ticket) => ticket.status === 'done').length,
        };
      });
    return { releases };
  },
});
