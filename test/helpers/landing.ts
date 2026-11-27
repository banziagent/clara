/**
 * A repository with work to land, as a run leaves it (D9): a commit on its own branch, the
 * ticket handed in for review by an agent, a bare repository standing in for the remote, and
 * the fake `gh`. Shared by the tests of landing and of approving through the server.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LandOptions } from '../../library/conductor/land.js';
import { systemEnv } from '../../library/env.js';
import type { Ticket } from '../../library/model/types.js';
import { execute, type Session } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketCreate } from '../../library/ops/tickets.js';
import { ticketApprove, ticketClaim, ticketComplete } from '../../library/ops/workflow.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { fakeGh } from './agents.js';
import { cliSession } from './cli.js';
import { tempDir } from './tmp.js';

export const BY = 'ada-lovelace';
export const AGENT = 'agent:claude';
export const RUN_BRANCH = 'clara/APP-1-sign-in-with-a-link';

export interface RepoOptions {
  onApprove?: 'pr' | 'merge' | 'none';
  /** Give the repository a remote named origin: a bare repository next to it. */
  remote?: boolean;
  branch?: string;
  /** The ticket's title, which strangers and agents may write. */
  title?: string;
}

export async function landingRepo(options: RepoOptions = {}) {
  const s = cliSession({ git: true });
  writeFileSync(join(s.dir, 'README.md'), '# app\n');
  s.git('add', 'README.md');
  s.git('commit', '-q', '-m', 'readme');
  // The remote is there before init, as in a clone, so init keeps approval opening a pull
  // request. Without one, init would merge instead; a board here asks for what it tests.
  const home = tempDir('clara-land-');
  const remote = join(home, 'remote.git');
  if (options.remote !== false) {
    s.git('init', '-q', '--bare', remote);
    s.git('remote', 'add', 'origin', remote);
  }
  await s.ok(['init', '--yes', '--key', 'APP']);
  const onApprove = options.onApprove ?? (options.remote === false ? 'pr' : undefined);
  if (onApprove !== undefined) {
    await s.ok(['config', 'conductor.on_approve', onApprove]);
  }
  const dir = join(s.dir, '.clara');
  const session: Session = {
    storage: diskStorage(dir),
    local: diskLocalStore(dir),
    env: systemEnv(),
  };
  const branch = options.branch ?? RUN_BRANCH;

  // The work, on its own branch, as a run leaves it.
  s.git('switch', '-q', '-c', branch);
  mkdirSync(join(s.dir, 'src'), { recursive: true });
  writeFileSync(join(s.dir, 'src', 'link.ts'), 'export const TTL_MINUTES = 15;\n');
  s.git('add', 'src');
  s.git('commit', '-q', '-m', 'sign in with a link');
  const commit = s.git('rev-parse', 'HEAD').trim();
  s.git('switch', '-q', 'main');

  await execute(ticketCreate, session, BY, {
    title: options.title ?? 'Sign in with a link',
    description: 'Send a link that signs the person in. Ask @octocat, who fixes #12 elsewhere.',
    criteria: ['Links expire after 15 minutes', 'A used link cannot be used again'],
  });
  await execute(ticketClaim, session, AGENT, { id: 'APP-1' });
  await execute(ticketComplete, session, AGENT, {
    id: 'APP-1',
    summary: 'Links expire after 15 minutes. Closes #3.',
    commit,
    branch,
  });

  const log = join(home, 'gh.jsonl');
  const optionsFor = (env: Record<string, string> = {}): LandOptions => ({
    root: s.dir,
    home,
    session,
    env: { ...process.env, FAKE_GH_LOG: log, ...env },
    by: BY,
    ticket: 'APP-1',
    gh: fakeGh(),
  });
  return {
    s,
    root: s.dir,
    home,
    remote,
    session,
    branch,
    commit,
    optionsFor,
    async approve() {
      await execute(ticketApprove, session, BY, { id: 'APP-1' });
    },
    async ticket(): Promise<Ticket> {
      return (await loadBoard(session.storage)).tickets.get('APP-1') as Ticket;
    },
    calls(): { args: string[]; body: string | null; env: Record<string, string | null> }[] {
      if (!existsSync(log)) return [];
      return readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    },
  };
}
