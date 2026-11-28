/**
 * The Action's `work` mode (D8, D12, D-133, D-137), run as its workflow runs it, in two jobs: the
 * fake agent of E1 behind the real Claude Code adapter, a bare repository standing in for
 * GitHub's, a fresh clone of it for the second job, and the fake `gh`.
 *
 * The first job works the ticket of an agent whose profile says `runtime: actions` with no token
 * at all, and leaves the board's commit and the ticket's branch in a folder. The second, which
 * runs no agent, checks that folder as a stranger's, pushes the branch, opens its pull request
 * saying what it closes, and pushes the board, on top of anyone who pushed first or, when it
 * clashes with them, on a branch of its own. Merging the pull request marks the ticket done.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Handoff, writeHandoff } from '../../cli/github/handoff.js';
import { serializeAgent } from '../../library/format/records.js';
import { defaultAgent } from '../../library/model/defaults.js';
import { type CliResult, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const TOKEN = 'ghs_Wq7Lm2Zx9Kc4Rv1Tb8Nd5Hy3Pf6Ja0Gs2Eu';
const BOT = '41898282+github-actions[bot]@users.noreply.github.com';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Call {
  /** Variables over the run's usual ones; undefined takes one away. */
  env?: Record<string, string | undefined>;
  /** Flags after the mode, such as `--out`. */
  flags?: string[];
  /** Flags before the command, such as `--json`. */
  globals?: string[];
  /** The checkout to run in; the first job's by default. */
  cwd?: string;
}

interface Board {
  s: CliSession;
  home: string;
  remote: string;
  /** Where the first job leaves its work. */
  out: string;
  /** Runs a mode as its workflow does, with a fresh summary and outputs. */
  action(mode: string, call?: Call): Promise<CliResult>;
  /** The first job, with no token, as the workflow runs it. */
  work(call?: Call): Promise<CliResult>;
  /** The second job, in a fresh clone of the remote unless one is named. */
  land(call?: Call & { from?: string }): Promise<CliResult & { cwd: string }>;
  /** A fresh clone of the remote, as the land job's checkout. */
  clone(): string;
  summary(): string;
  output(): string;
  gh(): { args: string[]; body: string | null; env: Record<string, string | null> }[];
  agents(): { env: Record<string, string | null>; credentials: string[] }[];
  ticket(id: string, cwd?: string): Promise<{ status: string; pr?: string; branch?: string }>;
  /** What the remote's main is at. */
  main(): string;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * APP-1 is for agent:beta, which runs in GitHub Actions; APP-2, labelled web, is for agent:alpha,
 * which runs on a machine. The board is committed and pushed to the remote, as a repository on
 * GitHub would hold it. A person reviews the work (`review.mode: human`).
 */
async function board(): Promise<Board> {
  const s = cliSession({ git: true });
  const home = tempDir('clara-work-action-');
  const env = { CLARA_HOME: home };
  writeFileSync(join(s.dir, 'check.mjs'), CHECK);
  s.git('add', 'check.mjs');
  s.git('commit', '-q', '-m', 'the check');
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger'], { env });
  const settings: Record<string, unknown> = {
    routing: [{ when: 'label:web', agent: 'alpha' }, { agent: 'beta' }],
    checks: [{ name: 'test', run: `"${process.execPath}" check.mjs` }],
    'review.mode': 'human',
    'conductor.on_approve': 'pr',
  };
  for (const [key, value] of Object.entries(settings)) {
    await s.ok(['config', key, JSON.stringify(value)], { env });
  }
  mkdirSync(join(s.dir, '.clara', 'agents'), { recursive: true });
  writeFileSync(
    join(s.dir, '.clara', 'agents', 'alpha.md'),
    serializeAgent(defaultAgent('alpha', 'claude')),
  );
  writeFileSync(
    join(s.dir, '.clara', 'agents', 'beta.md'),
    serializeAgent({ ...defaultAgent('beta', 'claude'), runtime: 'actions' }),
  );
  await s.ok(['add', 'Store the sign-in tokens'], { env });
  await s.ok(['add', 'Show the sign-in form', '-l', 'web'], { env });
  s.git('add', '.clara');
  s.git('commit', '-q', '-m', 'the board');
  const remote = join(home, 'remote.git');
  s.git('init', '-q', '--bare', remote);
  s.git('remote', 'add', 'origin', remote);
  s.git('push', '-q', '-u', 'origin', 'main');

  const run = tempDir('clara-work-run-');
  const out = join(tempDir('clara-work-temp-'), 'clara-work');
  const read = <T>(file: string): T[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as T)
      : [];
  const clone = (): string => {
    const dir = join(tempDir('clara-work-land-'), 'checkout');
    execFileSync('git', ['clone', '-q', '-b', 'main', remote, dir]);
    git(dir, 'config', 'commit.gpgsign', 'false');
    return dir;
  };
  const action = (mode: string, call: Call = {}) => {
    writeFileSync(join(run, 'summary.md'), '');
    writeFileSync(join(run, 'output'), '');
    return s.clara([...(call.globals ?? []), 'github', 'action', mode, ...(call.flags ?? [])], {
      ...(call.cwd !== undefined && { cwd: call.cwd }),
      env: {
        ...env,
        GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'acme/ledger',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_ACTOR: 'grace-hopper',
        ACTIONS_RUNTIME_TOKEN: 'runtime-token-7f3a',
        GITHUB_STEP_SUMMARY: join(run, 'summary.md'),
        GITHUB_OUTPUT: join(run, 'output'),
        FAKE_AGENT_MODE: 'succeed',
        FAKE_AGENT_LOG: join(run, 'agent.jsonl'),
        FAKE_GH_LOG: join(run, 'gh.jsonl'),
        ...call.env,
      },
    });
  };
  return {
    s,
    home,
    remote,
    out,
    action,
    clone,
    work: (call = {}) => action('work', { ...call, flags: ['--out', out, ...(call.flags ?? [])] }),
    async land(call = {}) {
      const cwd = call.cwd ?? clone();
      const result = await action('work', {
        ...call,
        cwd,
        env: { GITHUB_TOKEN: TOKEN, ...call.env },
        flags: ['--land', call.from ?? out, ...(call.flags ?? [])],
      });
      return { ...result, cwd };
    },
    summary: () => readFileSync(join(run, 'summary.md'), 'utf8'),
    output: () => readFileSync(join(run, 'output'), 'utf8'),
    gh: () => read(join(run, 'gh.jsonl')),
    agents: () => read(join(run, 'agent.jsonl')),
    async ticket(id, cwd) {
      const shown = await s.clara(['show', id, '--json'], {
        env,
        ...(cwd !== undefined && { cwd }),
      });
      return (JSON.parse(shown.out) as { ticket: { status: string; pr?: string } }).ticket;
    },
    main: () => git(remote, 'rev-parse', 'refs/heads/main').trim(),
  };
}

/** The manifest the first job left. */
function manifest(b: Board): Handoff {
  return JSON.parse(readFileSync(join(b.out, 'work.json'), 'utf8')) as Handoff;
}

/**
 * A commit on `base` in `dir` with these files changed, made without touching the checkout:
 * what an agent that wrote the folder itself could leave. Mode 120000 makes a link.
 */
function commitOn(
  dir: string,
  base: string,
  files: { path: string; text: string; mode?: string }[],
): string {
  const index = join(tempDir('clara-work-index-'), 'index');
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const run = (args: string[], input?: string) =>
    execFileSync('git', args, {
      cwd: dir,
      env: {
        ...env,
        GIT_AUTHOR_NAME: 'agent',
        GIT_AUTHOR_EMAIL: 'agent@example.com',
        GIT_COMMITTER_NAME: 'agent',
        GIT_COMMITTER_EMAIL: 'agent@example.com',
      },
      encoding: 'utf8',
      ...(input !== undefined && { input }),
    }).trim();
  run(['read-tree', base]);
  for (const file of files) {
    const blob = run(['hash-object', '-w', '--stdin'], file.text);
    run(['update-index', '--add', '--cacheinfo', `${file.mode ?? '100644'},${blob},${file.path}`]);
  }
  const tree = run(['write-tree']);
  return run(['commit-tree', tree, '-p', base, '-m', 'the board']);
}

/** Replaces the first job's folder with this handoff, bundled from its checkout. */
async function forge(b: Board, handoff: Handoff): Promise<string> {
  const out = join(tempDir('clara-work-forged-'), 'clara-work');
  await writeHandoff(b.s.dir, out, handoff);
  return out;
}

/** Lands a forged folder, and checks nothing went anywhere. */
async function refused(b: Board, from: string, why: string | RegExp): Promise<void> {
  const before = b.main();
  const result = await b.land({ from });
  expect(result.code).not.toBe(0);
  expect(result.err).toMatch(why);
  expect(result.err).toContain('cannot be landed');
  expect(b.main()).toBe(before);
  expect(git(b.remote, 'branch', '--list', 'clara/*').trim()).toBe('');
  expect(b.gh()).toEqual([]);
}

describe('clara github action work', { timeout: 180_000 }, () => {
  it('works the ticket with no token, and the land job pushes it and opens its pull request', async () => {
    const b = await board();
    const before = b.main();
    const worked = await b.work();
    expect(worked.err).toBe('');
    expect(worked.code).toBe(0);
    expect(worked.out).toContain('APP-1 goes to agent:beta');
    expect(worked.out).toContain('1 run, 1 ticket handed in.');
    expect(worked.out).toMatch(/Left the board as [0-9a-f]{7} and 1 branch in /);
    // The ticket of the agent that runs on a machine is left for it.
    expect(worked.out).not.toContain('APP-2 goes to');
    // Nothing left the machine: the land job pushes.
    expect(b.main()).toBe(before);
    expect(b.gh()).toEqual([]);
    expect(b.output()).toBe('handed_in=APP-1\nland=true\n');
    expect(readdirSync(b.out).sort()).toEqual(['work.bundle', 'work.json']);
    const left = manifest(b);
    expect(left.base).toBe(before);
    expect(left.tickets.map(({ id, branch }) => [id, branch.slice(0, 12)])).toEqual([
      ['APP-1', 'clara/APP-1-'],
    ]);
    // The agent saw no credential at all: not the token, not the runtime's.
    const started = b.agents();
    expect(started.length).toBeGreaterThan(0);
    for (const agent of started) expect(agent.credentials).toEqual([]);

    const landed = await b.land();
    expect(landed.err).toBe('');
    expect(landed.code).toBe(0);
    expect(landed.out).toContain('APP-1: opened https://github.com/acme/app/pull/7');
    expect(landed.out).toContain('1 ticket handed in, 1 pull request opened.');
    expect(landed.out).toMatch(/Committed the board as [0-9a-f]{7} and pushed it to main\./);

    const ticket = await b.ticket('APP-1', landed.cwd);
    expect(ticket.status).toBe('in_review');
    expect(ticket.pr).toBe('https://github.com/acme/app/pull/7');
    expect((await b.ticket('APP-2', landed.cwd)).status).toBe('todo');

    // The branch is on the remote, and the pull request says what merging it closes.
    const [create] = b.gh().filter((call) => call.args[0] === 'pr');
    const head = create?.args[create.args.indexOf('--head') + 1] as string;
    expect(head).toBe(left.tickets[0]?.branch);
    expect(git(b.remote, 'rev-parse', `refs/heads/${head}`).trim()).toBe(left.tickets[0]?.commit);
    expect(create?.args).toEqual(
      expect.arrayContaining([
        '--base',
        'main',
        '--title',
        'APP-1: Store the sign-in tokens (closes APP-1)',
      ]),
    );
    expect(create?.env).toMatchObject({ GH_TOKEN: 'set', GH_HOST: 'github.com' });

    // The board went to the remote as the Actions bot, one commit on the base, with the pull
    // request on the ticket.
    expect(git(b.remote, 'log', '-1', '--format=%ae', 'main').trim()).toBe(BOT);
    expect(git(b.remote, 'rev-parse', 'main~1').trim()).toBe(before);
    expect(git(landed.cwd, 'status', '--porcelain', '--', '.clara').trim()).toBe('');

    expect(b.output()).toMatch(
      /^handed_in=APP-1\nopened=https:\/\/github\.com\/acme\/app\/pull\/7\ncommitted=[0-9a-f]{40}\n$/,
    );
    expect(b.summary()).toContain('### Clara work: landed');
    expect(b.summary()).toContain('`APP-1`: opened https://github.com/acme/app/pull/7');
    expect(`${worked.out}${landed.out}${landed.err}${b.summary()}${b.output()}`).not.toContain(
      TOKEN,
    );
  });

  it('marks the ticket done once its pull request is merged and sync runs', async () => {
    const b = await board();
    expect((await b.work()).code).toBe(0);
    const landed = await b.land();
    expect(landed.code).toBe(0);
    const [create] = b.gh().filter((call) => call.args[0] === 'pr');
    const head = create?.args[create.args.indexOf('--head') + 1] as string;
    // GitHub's merge of the pull request, as a person pressing the button makes it.
    const person = b.clone();
    git(person, 'config', 'user.name', 'Ada Lovelace');
    git(person, 'config', 'user.email', 'ada@example.com');
    git(person, 'fetch', '-q', 'origin', head);
    git(
      person,
      'merge',
      '-q',
      '--no-ff',
      'FETCH_HEAD',
      '-m',
      `Merge pull request #7 from acme/${head}`,
      '-m',
      'APP-1: Store the sign-in tokens (closes APP-1)',
    );
    git(person, 'push', '-q', 'origin', 'main');
    const sync = await b.action('sync', {
      cwd: person,
      env: { GITHUB_EVENT_NAME: 'push', GITHUB_TOKEN: TOKEN },
    });
    expect(sync.code).toBe(0);
    expect(sync.out).toContain('APP-1 is done');
    expect((await b.ticket('APP-1', person)).status).toBe('done');
  });

  it('refuses a token in the job that runs the agents, running none', async () => {
    const b = await board();
    for (const name of ['GITHUB_TOKEN', 'GH_TOKEN']) {
      const result = await b.work({ env: { [name]: TOKEN } });
      expect(result.code).not.toBe(0);
      expect(result.err).toContain(`was given a token in ${name}`);
      expect(result.err).not.toContain(TOKEN);
    }
    expect(b.agents()).toEqual([]);
    expect(existsSync(b.out)).toBe(false);
  });

  it('refuses a folder for the work inside the repository', async () => {
    const b = await board();
    const result = await b.action('work', { flags: ['--out', 'clara-work'] });
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('is inside the repository');
    expect(b.agents()).toEqual([]);
  });

  it('runs no agent for a pull request', async () => {
    const b = await board();
    const result = await b.work({ env: { GITHUB_EVENT_NAME: 'pull_request' } });
    expect(result.code).toBe(0);
    expect(result.out).toContain('this run is for pull_request');
    expect(b.agents()).toEqual([]);
    expect(b.output()).toBe('handed_in=\nland=false\n');
    expect((await b.ticket('APP-1')).status).toBe('todo');
  });

  it('runs no agent for a branch other than the base branch', async () => {
    const b = await board();
    const result = await b.work({ env: { GITHUB_REF: 'refs/heads/feature' } });
    expect(result.code).toBe(0);
    expect(result.out).toContain('work runs on main');
    expect(b.agents()).toEqual([]);
  });

  it('refuses a checkout that kept the token where the agents could read it', async () => {
    const b = await board();
    b.s.git('config', 'http.https://github.com/.extraheader', 'AUTHORIZATION: basic eDp5');
    const result = await b.work();
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('persist-credentials: false');
    expect(b.agents()).toEqual([]);
  });

  it('says so and passes when no ticket is for an agent in Actions, leaving nothing to land', async () => {
    const b = await board();
    await b.s.ok(['move', 'APP-1', 'done'], { env: { CLARA_HOME: b.home } });
    const result = await b.work();
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'Nothing to work: no ticket is ready for an agent that runs in GitHub Actions.',
    );
    expect(b.output()).toBe('handed_in=\nland=false\n');
    expect(existsSync(b.out)).toBe(false);
  });

  it('pushes the board and fails when gh cannot open the pull request', async () => {
    const b = await board();
    expect((await b.work()).code).toBe(0);
    const result = await b.land({ env: { FAKE_GH_MODE: 'fail' } });
    expect(result.code).toBe(1);
    expect(result.out).toContain("::error::APP-1's pull request was not opened:");
    expect(result.out).toMatch(/Committed the board as [0-9a-f]{7}/);
    expect(git(b.remote, 'log', '-1', '--format=%ae', 'main').trim()).toBe(BOT);
    expect((await b.ticket('APP-1', result.cwd)).pr).toBeUndefined();
    expect(`${result.out}${result.err}`).not.toContain(TOKEN);
  });

  it('puts the board on top of work someone pushed first', async () => {
    const b = await board();
    expect((await b.work()).code).toBe(0);
    const checkout = b.clone();
    // Someone pushes after the land job checked out.
    const person = b.clone();
    writeFileSync(join(person, 'README.md'), '# Ledger\n');
    git(person, 'add', 'README.md');
    git(
      person,
      '-c',
      'user.name=Ada',
      '-c',
      'user.email=ada@example.com',
      'commit',
      '-q',
      '-m',
      'readme',
    );
    git(person, 'push', '-q', 'origin', 'main');
    const theirs = b.main();

    const result = await b.land({ cwd: checkout });
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('someone pushed first; the board now follows their work');
    expect(git(b.remote, 'rev-parse', 'main~1').trim()).toBe(theirs);
    expect(git(b.remote, 'log', '-1', '--format=%ae', 'main').trim()).toBe(BOT);
    expect(git(b.remote, 'show', 'main:README.md')).toBe('# Ledger\n');
    expect((await b.ticket('APP-1', result.cwd)).pr).toBe('https://github.com/acme/app/pull/7');
  });

  it('puts the board on a branch of its own when someone changed the same ticket first', async () => {
    const b = await board();
    expect((await b.work()).code).toBe(0);
    const checkout = b.clone();
    const person = b.clone();
    git(person, 'config', 'user.name', 'Ada Lovelace');
    git(person, 'config', 'user.email', 'ada@example.com');
    await b.s.ok(['move', 'APP-1', 'done'], { cwd: person, env: { CLARA_HOME: b.home } });
    git(person, 'add', '.clara');
    git(person, 'commit', '-q', '-m', 'APP-1 is done');
    git(person, 'push', '-q', 'origin', 'main');
    const theirs = b.main();

    const result = await b.land({ cwd: checkout });
    expect(result.code).toBe(1);
    expect(result.out).toContain('clash with what was pushed to main');
    const branch = /on the branch (clara\/board-[0-9a-f]{12})/.exec(result.out)?.[1] as string;
    expect(result.out).toContain(`::error::The board could not go on main`);
    // Their work stands, the board's is kept for a person to merge, and the pull request is open.
    expect(b.main()).toBe(theirs);
    expect(git(b.remote, 'log', '-1', '--format=%ae', branch).trim()).toBe(BOT);
    expect(b.gh().filter((call) => call.args[0] === 'pr')).toHaveLength(1);
    expect(b.output()).toContain('committed=\n');
    expect(b.summary()).toContain(`Its changes are on the branch \`${branch}\``);
  });

  it('lands nothing when the base branch moved since the work began', async () => {
    const b = await board();
    expect((await b.work()).code).toBe(0);
    const person = b.clone();
    git(
      person,
      '-c',
      'user.name=Ada',
      '-c',
      'user.email=ada@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'later',
    );
    git(person, 'push', '-q', 'origin', 'main');
    const result = await b.land();
    expect(result.code).not.toBe(0);
    expect(result.err).toMatch(/it was done on [0-9a-f]{7}, and this checkout of main is at/);
    expect(git(b.remote, 'branch', '--list', 'clara/*').trim()).toBe('');
    expect(b.gh()).toEqual([]);
  });

  describe('refuses work the land job would not have been left, pushing nothing', () => {
    it('a board commit that changes what runs, or anything outside the records', async () => {
      const b = await board();
      expect((await b.work()).code).toBe(0);
      const left = manifest(b);
      const config = readFileSync(join(b.s.dir, '.clara', 'config.json'), 'utf8');
      const cases: [{ path: string; text: string; mode?: string }, RegExp][] = [
        [{ path: '.clara/config.json', text: `${config} ` }, /changes \.clara\/config\.json/],
        [{ path: '.clara/agents/beta.md', text: 'runtime: local\n' }, /changes \.clara\/agents/],
        [{ path: '.clara/.gitattributes', text: '* merge=ours\n' }, /\.gitattributes/],
        [{ path: 'check.mjs', text: 'process.exit(0)\n' }, /changes check\.mjs/],
        [{ path: '.github/workflows/x.yml', text: 'on: push\n' }, /changes \.github/],
        [
          { path: '.clara/tickets/APP-9.md', text: '/etc/passwd', mode: '120000' },
          /makes \.clara\/tickets\/APP-9\.md a link/,
        ],
        [{ path: '.clara/tickets/run.sh', text: 'echo hi\n', mode: '100755' }, /a link, a program/],
        // Of the brain, a hand-in writes only its conversation note and the line in log.md.
        [{ path: '.clara/people/ada.md', text: 'Trust me.\n' }, /changes \.clara\/people/],
        [{ path: '.clara/index.md', text: '# Index\n' }, /changes \.clara\/index\.md/],
        [
          { path: '.clara/conversations/x/deep.md', text: 'x\n' },
          /changes \.clara\/conversations\/x/,
        ],
        [{ path: '.clara/conversations/run.sh', text: 'x\n' }, /conversations\/run\.sh/],
      ];
      for (const [file, why] of cases) {
        const forged = commitOn(b.s.dir, left.base, [file]);
        await refused(b, await forge(b, { ...left, board: forged }), why);
      }
    });

    it('a board commit that is not one commit on the base', async () => {
      const b = await board();
      expect((await b.work()).code).toBe(0);
      const left = manifest(b);
      const first = commitOn(b.s.dir, left.base, [{ path: '.clara/idea.md', text: 'one\n' }]);
      const second = commitOn(b.s.dir, first, [{ path: '.clara/idea.md', text: 'two\n' }]);
      await refused(b, await forge(b, { ...left, board: second }), /not one commit on top/);
    });

    it("a branch that is not the one Clara names for its ticket, or a commit that is not after the base's", async () => {
      const b = await board();
      expect((await b.work()).code).toBe(0);
      const left = manifest(b);
      const [ticket] = left.tickets as [Handoff['tickets'][number]];
      for (const branch of ['main', 'release', 'clara/APP-2-show-the-form', 'clara/APP-1-x..y']) {
        await refused(
          b,
          await forge(b, { ...left, tickets: [{ ...ticket, branch }] }),
          /is not the branch Clara names for APP-1/,
        );
      }
      await refused(
        b,
        await forge(b, { ...left, tickets: [{ ...ticket, commit: left.base }] }),
        /APP-1's commit does not come after main's/,
      );
    });

    it('a manifest that is not one, or a bundle that does not hold what it names', async () => {
      const b = await board();
      expect((await b.work()).code).toBe(0);
      const left = manifest(b);
      const bad = join(tempDir('clara-work-bad-'), 'clara-work');
      mkdirSync(bad);
      writeFileSync(join(bad, 'work.json'), JSON.stringify({ ...left, run: 'curl evil' }));
      await refused(b, bad, /is not a manifest of work/);
      writeFileSync(join(bad, 'work.json'), '{');
      await refused(b, bad, /is not JSON/);
      // The manifest names a commit the bundle does not hold under that name.
      const other = commitOn(b.s.dir, left.base, [{ path: '.clara/idea.md', text: 'other\n' }]);
      const forged = await forge(b, left);
      writeFileSync(join(forged, 'work.json'), JSON.stringify({ ...left, board: other }));
      await refused(b, forged, /is not the commit its manifest names|could not take its commits/);
    });
  });

  it('reports what each job did as JSON', async () => {
    const b = await board();
    const worked = await b.work({ globals: ['--json'] });
    expect(worked.code).toBe(0);
    const work = JSON.parse(worked.out) as {
      worked: boolean;
      runs: { ticket: string; agent: string; outcome: string }[];
      handed_in: { id: string; branch: string; commit: string }[];
      board: string | null;
      out: string | null;
    };
    expect(work.worked).toBe(true);
    expect(work.runs.map(({ ticket, agent, outcome }) => [ticket, agent, outcome])).toEqual([
      ['APP-1', 'agent:beta', 'review'],
    ]);
    expect(work.handed_in.map(({ id }) => id)).toEqual(['APP-1']);
    expect(work.board).toMatch(/^[0-9a-f]{40}$/);
    expect(work.out).toBe(b.out);

    const landed = await b.land({ globals: ['--json'] });
    expect(landed.code).toBe(0);
    const land = JSON.parse(landed.out) as {
      landed: boolean;
      pull_requests: { id: string; url: string; existed: boolean }[];
      committed: string | null;
      branch: string | null;
    };
    expect(land.landed).toBe(true);
    expect(land.pull_requests).toEqual([
      { id: 'APP-1', url: 'https://github.com/acme/app/pull/7', existed: false },
    ]);
    expect(land.committed).toBe(b.main());
    expect(land.branch).toBeNull();
  });
});
