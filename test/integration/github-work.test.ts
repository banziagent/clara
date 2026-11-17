/**
 * The Action's `work` mode (D8, D12, D-133), run as its workflow runs it: the fake agent of E1
 * behind the real Claude Code adapter, a bare repository standing in for GitHub's, and the fake
 * `gh`. A ticket of an agent whose profile says `runtime: actions` is worked, its branch pushed
 * and its pull request opened, saying what it closes; the board is committed and pushed; and
 * merging the pull request marks the ticket done by the merge rules. The token never reaches an
 * agent, and nothing runs for a pull request.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializeAgent } from '../../library/format/records.js';
import { defaultAgent } from '../../library/model/defaults.js';
import { type CliResult, type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const TOKEN = 'ghs_Wq7Lm2Zx9Kc4Rv1Tb8Nd5Hy3Pf6Ja0Gs2Eu';

const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

interface Board {
  s: CliSession;
  home: string;
  remote: string;
  /** Runs a mode as its workflow does, with these variables over the usual ones. */
  action(
    mode: string,
    env?: Record<string, string | undefined>,
    args?: string[],
  ): Promise<CliResult>;
  summary(): string;
  output(): string;
  gh(): { args: string[]; body: string | null; env: Record<string, string | null> }[];
  agents(): { env: Record<string, string | null>; credentials: string[] }[];
  ticket(id: string): Promise<{ status: string; pr?: string; branch?: string }>;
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
  writeFileSync(join(run, 'summary.md'), '');
  writeFileSync(join(run, 'output'), '');
  const read = <T>(file: string): T[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as T)
      : [];
  return {
    s,
    home,
    remote,
    action: (mode, extra = {}, args = []) =>
      s.clara([...args, 'github', 'action', mode], {
        env: {
          ...env,
          GITHUB_ACTIONS: 'true',
          GITHUB_REPOSITORY: 'acme/ledger',
          GITHUB_EVENT_NAME: 'schedule',
          GITHUB_REF: 'refs/heads/main',
          GITHUB_ACTOR: 'grace-hopper',
          GITHUB_TOKEN: TOKEN,
          GH_TOKEN: TOKEN,
          ACTIONS_RUNTIME_TOKEN: 'runtime-token-7f3a',
          GITHUB_STEP_SUMMARY: join(run, 'summary.md'),
          GITHUB_OUTPUT: join(run, 'output'),
          FAKE_AGENT_MODE: 'succeed',
          FAKE_AGENT_LOG: join(run, 'agent.jsonl'),
          FAKE_GH_LOG: join(run, 'gh.jsonl'),
          ...extra,
        },
      }),
    summary: () => readFileSync(join(run, 'summary.md'), 'utf8'),
    output: () => readFileSync(join(run, 'output'), 'utf8'),
    gh: () => read(join(run, 'gh.jsonl')),
    agents: () => read(join(run, 'agent.jsonl')),
    async ticket(id) {
      const shown = await s.clara(['show', id, '--json'], { env });
      return (JSON.parse(shown.out) as { ticket: { status: string; pr?: string } }).ticket;
    },
  };
}

describe('clara github action work', { timeout: 180_000 }, () => {
  it("works the Actions agent's ticket, opens its pull request and pushes the board", async () => {
    const b = await board();
    const result = await b.action('work');
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toContain('APP-1 goes to agent:beta');
    expect(result.out).toContain('APP-1: opened https://github.com/acme/app/pull/7');
    expect(result.out).toContain('1 run, 1 ticket handed in, 1 pull request opened.');
    expect(result.out).toMatch(/Committed the board as [0-9a-f]{7} and pushed it to main\./);
    // The ticket of the agent that runs on a machine is left for it.
    expect(result.out).not.toContain('APP-2 goes to');
    expect((await b.ticket('APP-2')).status).toBe('todo');

    const ticket = await b.ticket('APP-1');
    expect(ticket.status).toBe('in_review');
    expect(ticket.pr).toBe('https://github.com/acme/app/pull/7');

    // The branch is on the remote, and the pull request says what merging it closes.
    const [create] = b.gh().filter((call) => call.args[0] === 'pr');
    const head = create?.args[create.args.indexOf('--head') + 1] as string;
    expect(head).toMatch(/^clara\/APP-1-/);
    expect(b.s.git('ls-remote', '--heads', 'origin', head)).toContain(`refs/heads/${head}`);
    expect(create?.args).toEqual(
      expect.arrayContaining([
        '--base',
        'main',
        '--title',
        'APP-1: Store the sign-in tokens (closes APP-1)',
      ]),
    );
    expect(create?.env).toMatchObject({ GH_TOKEN: 'set', GH_HOST: 'github.com' });

    // The board went to the remote as the Actions bot, with the pull request on the ticket.
    const pushed = b.s.git('log', '-1', '--format=%ae%n%s', 'origin/main').split('\n');
    expect(pushed[0]).toBe('41898282+github-actions[bot]@users.noreply.github.com');
    expect(b.s.git('status', '--porcelain', '--', '.clara').trim()).toBe('');

    // The agent saw no credential at all: not the token, not the runtime's.
    const started = b.agents();
    expect(started.length).toBeGreaterThan(0);
    for (const agent of started) expect(agent.credentials).toEqual([]);

    expect(b.output()).toMatch(
      /^handed_in=APP-1\nopened=https:\/\/github\.com\/acme\/app\/pull\/7\ncommitted=[0-9a-f]{40}\n$/,
    );
    expect(b.summary()).toContain('### Clara work');
    expect(b.summary()).toContain(
      '`APP-1` handed in by `agent:beta`: https://github.com/acme/app/pull/7',
    );
    expect(`${result.out}${result.err}${b.summary()}${b.output()}`).not.toContain(TOKEN);
  });

  it('marks the ticket done once its pull request is merged and sync runs', async () => {
    const b = await board();
    expect((await b.action('work')).code).toBe(0);
    const [create] = b.gh().filter((call) => call.args[0] === 'pr');
    const head = create?.args[create.args.indexOf('--head') + 1] as string;
    // GitHub's merge of the pull request, as a person pressing the button makes it.
    b.s.git(
      'merge',
      '-q',
      '--no-ff',
      head,
      '-m',
      `Merge pull request #7 from acme/${head}`,
      '-m',
      'APP-1: Store the sign-in tokens (closes APP-1)',
    );
    b.s.git('push', '-q', 'origin', 'main');
    const sync = await b.action('sync', { GITHUB_EVENT_NAME: 'push' });
    expect(sync.code).toBe(0);
    expect(sync.out).toContain('APP-1 is done');
    expect((await b.ticket('APP-1')).status).toBe('done');
  });

  it('runs no agent for a pull request', async () => {
    const b = await board();
    const result = await b.action('work', { GITHUB_EVENT_NAME: 'pull_request' });
    expect(result.code).toBe(0);
    expect(result.out).toContain('this run is for pull_request');
    expect(b.agents()).toEqual([]);
    expect((await b.ticket('APP-1')).status).toBe('todo');
  });

  it('runs no agent for a branch other than the base branch', async () => {
    const b = await board();
    const result = await b.action('work', { GITHUB_REF: 'refs/heads/feature' });
    expect(result.code).toBe(0);
    expect(result.out).toContain('work runs on main');
    expect(b.agents()).toEqual([]);
  });

  it('refuses a checkout that kept the token where the agents could read it', async () => {
    const b = await board();
    b.s.git('config', 'http.https://github.com/.extraheader', 'AUTHORIZATION: basic eDp5');
    const result = await b.action('work');
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('persist-credentials: false');
    expect(b.agents()).toEqual([]);
  });

  it('says so and passes when no ticket is for an agent in Actions', async () => {
    const b = await board();
    await b.s.ok(['move', 'APP-1', 'done'], { env: { CLARA_HOME: b.home } });
    const result = await b.action('work');
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'Nothing to work: no ticket is ready for an agent that runs in GitHub Actions.',
    );
    expect(b.output()).toBe('handed_in=\nopened=\ncommitted=\n');
  });

  it('pushes the board and fails when gh cannot open the pull request', async () => {
    const b = await board();
    const result = await b.action('work', { FAKE_GH_MODE: 'fail' });
    expect(result.code).toBe(1);
    expect(result.out).toContain("::error::APP-1's pull request was not opened:");
    expect(result.out).toMatch(/Committed the board as [0-9a-f]{7}/);
    expect((await b.ticket('APP-1')).pr).toBeUndefined();
    expect(`${result.out}${result.err}`).not.toContain(TOKEN);
  });

  it('reports what it did as JSON', async () => {
    const b = await board();
    const result = await b.action('work', {}, ['--json']);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out) as {
      worked: boolean;
      runs: { ticket: string; agent: string; outcome: string }[];
      pull_requests: { id: string; url: string; existed: boolean }[];
      committed: string | null;
    };
    expect(report.worked).toBe(true);
    expect(report.runs.map(({ ticket, agent, outcome }) => [ticket, agent, outcome])).toEqual([
      ['APP-1', 'agent:beta', 'review'],
    ]);
    expect(report.pull_requests).toEqual([
      { id: 'APP-1', url: 'https://github.com/acme/app/pull/7', existed: false },
    ]);
    expect(report.committed).toMatch(/^[0-9a-f]{40}$/);
  });
});
