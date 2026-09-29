// Budgets that need the library, measured through the built `clara/node` the way a user's
// code would load it. Loaded by scripts/budgets.mjs.
//
// Board data for 10,000 tickets, warm: a board of 10,000 ticket files on disk, read once to
// fill the cache, then `ticket.list` over every live ticket: listing the folder, checking each
// file's tag against the cache, and querying and sorting the result. That is what the web
// board does each time the board changes.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TICKETS = 10_000;
const RUNS = 15;

// Generated tickets read like a real backlog: a few hundred distinct titles, spread across
// statuses, types, priorities, people, agents, labels and sprints by a seeded generator.
const VERBS = ['Add', 'Fix', 'Cache', 'Retry', 'Log', 'Validate', 'Paginate', 'Rate-limit'];
const THINGS = [
  'the password reset email',
  'the invoice export',
  'webhook delivery',
  'the session refresh',
  'search results for archived projects',
  'the billing page totals',
  'the audit log download',
  'team invitations',
  'the CSV importer',
  'avatar uploads',
  'the onboarding checklist',
  'API keys for service accounts',
];
const PEOPLE = ['sherwin', 'bharat', 'agent:claude', 'agent:codex', undefined];
const LABELS = ['backend', 'frontend', 'billing', 'auth', 'infra', 'docs'];

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Ranks like `rules/rank.ts` spaces a column: four base-36 digits, eight apart, no trailing 0. */
function ranks(count) {
  const out = [];
  let value = 36 ** 4 / 2 + 1 - Math.floor(count / 2) * 8;
  for (let i = 0; i < count; i++) {
    if (value % 36 === 0) value += 1;
    out.push(value.toString(36).padStart(4, '0'));
    value += 8;
  }
  return out;
}

async function writeBoard(clara, dir) {
  // A throwaway folder, so it skips fsync: on macOS each one flushes the drive's cache and
  // 10,000 of them take 35 seconds (docs/BENCHMARKS.md). The board it reads back is the same.
  const storage = clara.diskStorage(dir, { fsync: false });
  const session = { storage, env: clara.systemEnv() };
  await clara.execute(clara.projectInit, session, 'sherwin', { key: 'GEN', name: 'Benchmark' });
  const random = seeded(10_000);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const order = ranks(TICKETS);
  const changes = [];
  for (let n = 1; n <= TICKETS; n++) {
    const status = pick(['backlog', 'todo', 'todo', 'in_progress', 'in_review', 'done', 'done']);
    const day = String(1 + (n % 28)).padStart(2, '0');
    const assignee = status === 'backlog' || status === 'todo' ? undefined : pick(PEOPLE);
    const ticket = {
      id: `GEN-${n}`,
      title: `${pick(VERBS)} ${pick(THINGS)}`,
      type: pick(['story', 'task', 'task', 'bug', 'chore', 'spike']),
      status,
      priority: pick(['p0', 'p1', 'p2', 'p2', 'p3']),
      points: pick([1, 2, 3, 5, 8, undefined]),
      assignee,
      labels: [pick(LABELS)],
      sprint: status === 'backlog' ? undefined : `S${1 + (n % 12)}`,
      depends_on: n > 1 && n % 9 === 0 ? [`GEN-${n - 1}`] : [],
      links: { relates: [], duplicates: [] },
      rank: order[n - 1],
      created: `2026-10-${day}T09:00:00Z`,
      updated: `2026-11-${day}T16:30:00Z`,
      started: status === 'backlog' || status === 'todo' ? undefined : `2026-11-${day}T10:00:00Z`,
      completed: status === 'done' ? `2026-11-${day}T16:30:00Z` : undefined,
      body: `Customers reported this in support thread ${n}. Reproduce it first, then fix it.\n\n## Acceptance criteria\n\n- [ ] Covered by a test\n- [ ] Noted in the changelog\n`,
    };
    for (const key of Object.keys(ticket)) if (ticket[key] === undefined) delete ticket[key];
    const content = clara.serializeTicket(ticket);
    changes.push({ type: 'write', path: clara.ticketPath(ticket.id), content });
  }
  // One commit, so generating the board stays quick; the measurement reads it file by file.
  await storage.commit(changes, 'Generate a 10,000-ticket board');
}

export async function measure({ root, record }) {
  const clara = await import(pathToFileURL(join(root, 'dist', 'node.js')).href);
  const work = mkdtempSync(join(tmpdir(), 'clara-budget-'));
  try {
    const dir = join(work, '.clara');
    await writeBoard(clara, dir);
    const cache = clara.createBoardCache();
    const session = { storage: clara.diskStorage(dir), env: clara.systemEnv(), cache };
    const list = () => clara.execute(clara.ticketList, session, 'sherwin', {});
    const first = await list();
    if (first.value.count !== TICKETS || first.value.tickets.length !== TICKETS)
      throw new Error(`the board has ${first.value.count} live tickets, not ${TICKETS}`);
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < RUNS; i++) {
      const started = process.hrtime.bigint();
      await list();
      best = Math.min(best, Number(process.hrtime.bigint() - started) / 1e6);
    }
    record('Board data for 10,000 tickets, warm', best, 500, 'ms');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
