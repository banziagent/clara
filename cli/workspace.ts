/**
 * The home of a workspace (D13, 2): every project in it, each with what is in progress, what
 * is blocked and what needs the person asking. `clara workspace` prints it, and `clara serve`
 * answers it at `GET /api/home` for the web app's Home view.
 *
 * Each project is read through the same operations as its own board, as the person asking, so
 * what needs them is what `clara inbox` would say in that project. A project that cannot be
 * read is listed with what is wrong, and the others are still shown.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Env } from '../library/env.js';
import { isClaraError } from '../library/errors.js';
import {
  readWorkspace,
  WORKSPACE_FILE,
  type Workspace,
  workspaceProjects,
} from '../library/node/workspace.js';
import type { Card } from '../library/ops/board.js';
import { execute } from '../library/ops/engine.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { diskStorage } from '../library/storage/fs.js';

export interface HomeItem {
  id: string;
  title: string;
  assignee: string | null;
  /** For a blocked ticket, the question it waits on. */
  question?: string;
  /** Why it needs the person: blocked on their answer, theirs to review, or a mention. */
  why?: 'blocked' | 'review' | 'mention';
}

export interface HomeProject {
  key: string;
  name: string;
  /** The project of the repository the request came from. */
  current: boolean;
  in_progress: HomeItem[];
  blocked: HomeItem[];
  needs_you: HomeItem[];
  /** Set when the project could not be read; its lists are then empty. */
  problem?: { code: string; message: string; hint: string };
}

export interface Home {
  workspace: { name: string; dir: string };
  projects: HomeProject[];
}

interface Ticketish {
  id: string;
  title: string;
  assignee?: string | null;
  blocked_question?: string;
}

function item(ticket: Ticketish, why?: HomeItem['why']): HomeItem {
  return {
    id: ticket.id,
    title: ticket.title,
    assignee: ticket.assignee ?? null,
    ...(ticket.blocked_question !== undefined && { question: ticket.blocked_question }),
    ...(why !== undefined && { why }),
  };
}

interface Inbox {
  blocked: Ticketish[];
  review: Ticketish[];
  mentions: { ticket: Ticketish }[];
}

/** One project's part of the home, read as `actor`. */
async function projectHome(
  dir: string,
  key: string,
  actor: string,
  env: Env,
): Promise<HomeProject> {
  const session = { storage: diskStorage(dir), env };
  const run = async <O>(name: string): Promise<O> =>
    (await execute(findOperation(name) as AnyOperation, session, actor, {})).value as O;
  try {
    const board = await run<{ config: { name: string }; tickets: Card[] }>('board.get');
    const inbox = await run<Inbox>('activity.inbox');
    const seen = new Set<string>();
    const needs: HomeItem[] = [];
    const add = (ticket: Ticketish, why: HomeItem['why']) => {
      if (seen.has(ticket.id)) return;
      seen.add(ticket.id);
      needs.push(item(ticket, why));
    };
    for (const ticket of inbox.blocked) add(ticket, 'blocked');
    for (const ticket of inbox.review) add(ticket, 'review');
    for (const mention of inbox.mentions) add(mention.ticket, 'mention');
    return {
      key,
      name: board.config.name,
      current: false,
      in_progress: board.tickets.filter((t) => t.status === 'in_progress').map((t) => item(t)),
      blocked: board.tickets.filter((t) => t.status === 'blocked').map((t) => item(t)),
      needs_you: needs,
    };
  } catch (error) {
    if (!isClaraError(error)) throw error;
    return {
      key,
      name: key,
      current: false,
      in_progress: [],
      blocked: [],
      needs_you: [],
      problem: { code: error.code, message: error.message, hint: error.hint },
    };
  }
}

/** Every project of the workspace, in key order, as `actor` sees them. */
export async function workspaceHome(
  workspace: Workspace,
  actor: string,
  env: Env,
  current?: string,
): Promise<Home> {
  const projects = await Promise.all(
    workspaceProjects(workspace).map(async (project) => ({
      ...(await projectHome(project.dir, project.key, actor, env)),
      current: project.key === current,
    })),
  );
  return { workspace: { name: workspace.name, dir: workspace.dir }, projects };
}

/** The workspace in a folder, when the folder is one: for `clara workspace` run inside it. */
export function workspaceAt(dir: string): Workspace | undefined {
  return existsSync(join(dir, WORKSPACE_FILE)) ? readWorkspace(dir) : undefined;
}
