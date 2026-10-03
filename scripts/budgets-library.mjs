// Budgets that need the library, measured through the built `clara/node` the way a user's
// code would load it. Loaded by scripts/budgets.mjs.
//
// Board data for 10,000 tickets, warm: a board of 10,000 ticket files on disk, read once to
// fill the cache, then `ticket.list` over every live ticket: listing the folder, checking each
// file's tag against the cache, and querying and sorting the result. That is what the web
// board does each time the board changes.
//
// `clara list` on 1,000 tickets: a new Node process running the built CLI's `clara list` in
// a folder whose board holds 1,000 tickets, the way a person types it. It includes Node's own
// start-up, reading the board, and printing the table. The board is written first and measured
// once its files have settled, as a real board's mostly have, so each run after the first
// reuses the files the one before it parsed (D-042). The first run, which parses every file
// and writes the cache, is measured on its own and reported.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const TICKETS = 10_000;
const RUNS = 15;
/** How long after its last change the CLI keeps a file between commands: `SETTLE_MS` + 1 s. */
const SETTLED_AFTER_MS = 6_000;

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

async function writeBoard(clara, dir, count) {
  // A throwaway folder, so it skips fsync: on macOS each one flushes the drive's cache and
  // 10,000 of them take 35 seconds (docs/BENCHMARKS.md). The board it reads back is the same.
  const storage = clara.diskStorage(dir, { fsync: false });
  const session = { storage, env: clara.systemEnv() };
  await clara.execute(clara.projectInit, session, 'sherwin', { key: 'GEN', name: 'Benchmark' });
  const random = seeded(count);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const order = ranks(count);
  const changes = [];
  for (let n = 1; n <= count; n++) {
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
  await storage.commit(changes, `Generate a ${count}-ticket board`);
}

export async function measure({ root, cli, record, bestOf }) {
  const clara = await import(pathToFileURL(join(root, 'dist', 'node.js')).href);
  // The small board is written first, so it settles while the large one is measured.
  const small = mkdtempSync(join(tmpdir(), 'clara-budget-'));
  try {
    await writeBoard(clara, join(small, '.clara'), 1_000);
    const written = Date.now();
    await measureWarm(clara, record);
    await sleep(Math.max(0, written + SETTLED_AFTER_MS - Date.now()));
    measureList({ cli, record, bestOf, small });
  } finally {
    rmSync(small, { recursive: true, force: true });
  }
}

async function measureWarm(clara, record) {
  const work = mkdtempSync(join(tmpdir(), 'clara-budget-'));
  try {
    const dir = join(work, '.clara');
    await writeBoard(clara, dir, TICKETS);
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

function measureList({ cli, record, bestOf, small }) {
  const home = join(small, 'home');
  const env = { ...process.env, CLARA_HOME: home, NO_COLOR: '1' };
  let printed = '';
  const list = () => {
    const run = spawnSync(process.execPath, [cli, 'list'], { cwd: small, env, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`clara list exited ${run.status}: ${run.stderr}`);
    printed = run.stdout;
  };
  const first = bestOf(5, () => {
    rmSync(home, { recursive: true, force: true });
    list();
  });
  const listed = bestOf(RUNS, list);
  if (!printed.includes('GEN-1000')) throw new Error('clara list did not list the 1,000 tickets');
  // Windows opens files through the virus scanner, many times slower than macOS or Linux,
  // and no Windows machine has measured this yet: it is reported there, not enforced,
  // until the hosted CI gives a number to set a limit from (DECISIONS D-037).
  const windows = process.platform === 'win32';
  record('clara list on 1,000 tickets', listed, 200, 'ms', {
    enforced: !windows,
    note: windows ? 'reported only on Windows (D-037)' : undefined,
  });
  record('clara list on 1,000 tickets, first run', first, 200, 'ms', {
    enforced: false,
    note: 'reported: parses every file and writes the cache (D-042)',
  });
}
