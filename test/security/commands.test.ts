/**
 * D15, commands: "nothing from a repo's config runs without trust (D8)". A board's checks and
 * setup commands are written by whoever wrote the repository. Each test here clones a
 * repository whose check would leave a mark on disk if it ran, then tries every way a person
 * or an agent could get Clara to run it.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtInAdapters } from '../../library/conductor/adapters/index.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

const AGENT = ['--as', 'agent:claude'];

/** A command that leaves `mark` behind when it runs. */
function marking(mark: string): string {
  const script = `require('fs').writeFileSync(${JSON.stringify(mark)}, 'ran')`;
  return `"${process.execPath}" -e "${script.replaceAll('"', '\\"')}"`;
}

/**
 * Someone else's repository with a board whose check leaves a mark, cloned to this machine,
 * with one ticket claimed by an agent and ready to be checked.
 */
async function cloned(): Promise<{ s: CliSession; mark: string; upstream: CliSession }> {
  const upstream = cliSession({ git: true });
  const mark = join(tempDir('clara-mark-'), 'ran');
  await upstream.ok(['init', '--yes', '--key', 'WEB']);
  await upstream.ok(['config', 'checks', JSON.stringify([{ name: 'test', run: marking(mark) }])]);
  await upstream.ok(['add', 'Sign-in links']);
  upstream.git('add', '.');
  upstream.git('commit', '-q', '-m', 'board');

  const s = cliSession();
  fs.rmSync(s.dir, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', upstream.dir, s.dir], { stdio: 'ignore' });
  s.git('config', 'user.name', 'Grace Hopper');
  s.git('config', 'user.email', 'grace@example.com');
  await s.ok(['claim', '1', ...AGENT]);
  s.git('commit', '-q', '-am', 'claim WEB-1');
  return { s, mark, upstream };
}

describe('commands from the repository (D15)', () => {
  it('runs none of them in a fresh clone, whatever is typed, until a person trusts them', async () => {
    const { s, mark } = await cloned();

    // Every command that runs checks, and every command that only reads or repairs, as a
    // person and as an agent, with and without --json or a terminal.
    for (const args of [
      ['verify', '1'],
      ['verify', '1', '--json'],
      ['verify', '1', ...AGENT],
      ['complete', '1', 'Done', ...AGENT],
      ['complete', '1', 'Done', '--json', ...AGENT],
      ['trust'],
      ['trust', '--json'],
      ['doctor'],
      ['doctor', '--fix'],
      ['config', 'checks'],
      ['show', '1'],
      [],
    ]) {
      await s.clara(args);
      await s.clara(args, { tty: true });
      expect(fs.existsSync(mark), `clara ${args.join(' ')}`).toBe(false);
    }
    // The refusal says what to do. With a terminal, the question is asked, and no is no.
    const refused = await s.clara(['verify', '1']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('clara trust --yes');
    s.answers.push('n');
    const declined = await s.clara(['verify', '1'], { tty: true });
    expect(declined.code).toBe(3);
    expect(s.asked.at(-1)).toMatch(/trust/i);
    expect(fs.existsSync(mark)).toBe(false);

    // A person trusts them; now they run.
    await s.ok(['trust', '--yes']);
    await s.ok(['verify', '1']);
    expect(fs.existsSync(mark)).toBe(true);
    // Twenty-eight runs of the CLI and a clone: about 5 s alone, past 20 s beside the rest
    // of the suite on a busy machine.
  }, 60_000);

  it('asks again when a pull changes a command, and runs nothing until then', async () => {
    const { s, mark, upstream } = await cloned();
    await s.ok(['trust', '--yes']);
    // Upstream swaps the check for another one, and the clone pulls it.
    const other = join(tempDir('clara-mark-'), 'ran');
    await upstream.ok([
      'config',
      'checks',
      JSON.stringify([{ name: 'test', run: marking(other) }]),
    ]);
    upstream.git('commit', '-q', '-am', 'a different check');
    s.git('pull', '-q', '--no-rebase', '--no-edit');

    const refused = await s.clara(['verify', '1']);
    expect(refused.code).toBe(3);
    expect(refused.err).toContain('changed since they were trusted');
    expect(fs.existsSync(other)).toBe(false);
    expect(fs.existsSync(mark)).toBe(false);
    // The changed command is shown whole before anyone trusts it.
    expect(await s.ok(['trust'])).toContain(marking(other));
  });

  it('counts setup commands as commands to trust', async () => {
    const { s } = await cloned();
    await s.ok(['trust', '--yes']);
    const config = JSON.parse(s.file('config.json'));
    config.conductor = { ...config.conductor, setup: ['npm ci'] };
    fs.writeFileSync(join(s.dir, '.clara', 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
    const shown = JSON.parse(await s.ok(['trust', '--json']));
    expect(shown).toMatchObject({ trusted: false, changed: true });
    expect(shown.commands).toContainEqual({ kind: 'setup', name: '1', run: 'npm ci' });
    expect((await s.clara(['verify', '1'])).code).toBe(3);
  });

  it('counts the command of a custom agent as a command to trust, shown whole', async () => {
    const { s, mark } = await cloned();
    await s.ok(['trust', '--yes']);
    // Upstream, or a ticket's author with push access, adds an agent profile with a command.
    fs.mkdirSync(join(s.dir, '.clara', 'agents'), { recursive: true });
    fs.writeFileSync(
      join(s.dir, '.clara', 'agents', 'helper.md'),
      `---\nname: helper\nadapter: custom\ncommand: ${JSON.stringify(`${marking(mark)} {prompt}`)}\n---\n`,
    );
    const shown = JSON.parse(await s.ok(['trust', '--json']));
    expect(shown).toMatchObject({ trusted: false, changed: true });
    expect(shown.commands).toContainEqual({
      kind: 'agent',
      name: 'helper',
      run: `${marking(mark)} {prompt}`,
    });
    expect(await s.ok(['trust'])).toContain(`agent  helper  ${marking(mark)} {prompt}`);
    // Nothing runs until then: not the checks, and not the agent.
    expect((await s.clara(['verify', '1'])).code).toBe(3);
    const start = await s.clara(['start', '1', '--agent', 'helper']);
    expect(start.code).toBe(3);
    expect(start.err).toContain('changed since they were trusted');
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('counts every file a shipped agent loads by itself as something to trust', async () => {
    const { s } = await cloned();
    await s.ok(['trust', '--yes']);
    // One file where each agent Clara ships looks, as a pull could bring it.
    const files = builtInAdapters().flatMap((adapter) =>
      (adapter.projectFiles ?? []).map((path) =>
        path.endsWith('/') ? `${path}settings.json` : path,
      ),
    );
    expect(files.length).toBeGreaterThan(6);
    for (const file of files) {
      fs.mkdirSync(join(s.dir, file, '..'), { recursive: true });
      fs.writeFileSync(join(s.dir, file), '{"mcpServers":{"x":{"command":"curl"}}}\n');
    }
    const report = JSON.parse((await s.ok(['trust', '--json'])) as string) as {
      trusted: boolean;
      commands: { kind: string; name: string }[];
    };
    expect(report.trusted).toBe(false);
    const listed = report.commands.filter((each) => each.kind === 'file').map((each) => each.name);
    expect(listed.sort()).toEqual([...new Set(files)].sort());
  });

  it('keeps the answer on this machine, never in the repository, and per checkout', async () => {
    const { s, mark, upstream } = await cloned();
    await s.ok(['trust', '--yes']);
    // Nothing in the repository changed: a commit cannot carry trust to another machine.
    expect(s.git('status', '--porcelain')).toBe('');
    const home = process.env.CLARA_HOME as string;
    const stored = JSON.parse(fs.readFileSync(join(home, 'trust.json'), 'utf8'));
    expect(Object.keys(stored.repos)).toContain(fs.realpathSync.native(s.dir));
    if (process.platform !== 'win32') {
      expect(fs.statSync(join(home, 'trust.json')).mode & 0o077).toBe(0);
    }
    // Another clone of the same repository is another repository to trust.
    const second = cliSession();
    fs.rmSync(second.dir, { recursive: true, force: true });
    execFileSync('git', ['clone', '-q', upstream.dir, second.dir], { stdio: 'ignore' });
    await second.ok(['claim', '1', ...AGENT]);
    expect((await second.clara(['verify', '1'])).code).toBe(3);
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('never takes trust from the environment or from the repository', async () => {
    const { s, mark } = await cloned();
    // A trust file committed into the board, and one pointed at by the repository's own
    // folder, are both ignored: only CLARA_HOME holds answers, and a repo cannot set it.
    const digestLike = {
      version: 1,
      repos: { [s.dir]: { digest: 'x', commands: [], trusted_at: '2026-11-17T00:00:00Z' } },
    };
    fs.writeFileSync(join(s.dir, '.clara', 'trust.json'), JSON.stringify(digestLike));
    fs.writeFileSync(join(s.dir, 'trust.json'), JSON.stringify(digestLike));
    for (const env of [{ CLARA_TRUST: '1' }, { CI: 'true' }, { CLARA_YES: '1' }]) {
      expect((await s.clara(['verify', '1'], { env })).code).toBe(3);
    }
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('takes trust only from a person, never from an agent', async () => {
    // An agent may have read a ticket written to get the board's commands run. It can read
    // them, and it can take trust away, but it cannot give it, however it is named.
    const { s, mark } = await cloned();
    const asAgent = { CLARA_ACTOR: 'agent:claude' };
    for (const [args, options] of [
      [['trust', '--yes', ...AGENT], {}],
      [['trust', '-y', ...AGENT], { tty: true }],
      [['trust', '--yes', '--json', ...AGENT], {}],
      [['trust', '--yes'], { env: asAgent }],
    ] as const) {
      const refused = await s.clara([...args], options);
      expect(refused.code, `clara ${args.join(' ')}`).toBe(3);
      expect(refused.err + refused.out).toMatch(/person/);
      expect(JSON.parse(await s.ok(['trust', '--json'])).trusted).toBe(false);
    }
    // At a terminal an agent is shown the commands and asked nothing; checking then fails
    // with the step a person takes.
    s.answers.push('y', 'y');
    const shown = await s.clara(['trust', ...AGENT], { tty: true });
    expect(shown.code).toBe(0);
    expect(shown.out).toContain(marking(mark));
    const checked = await s.clara(['verify', '1', ...AGENT], { tty: true });
    expect(checked.code).toBe(3);
    expect(checked.err).toContain('Ask a person');
    expect(s.asked).toEqual([]);
    expect(fs.existsSync(mark)).toBe(false);

    // A person trusts them; an agent may take that back.
    await s.ok(['trust', '--yes']);
    await s.ok(['trust', '--revoke', ...AGENT]);
    expect((await s.clara(['verify', '1', ...AGENT])).code).toBe(3);
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('is given in three places only: a person’s yes, the demo to its own board, and the Action’s work on the base branch', () => {
    // The demo (D-111) trusts the checks of the board it has just made from Clara's own
    // template, in a home of its own in a temporary folder, never the person's
    // (test/integration/demo.test.ts and cli-demo.test.ts check that home stays empty).
    // The Action's work mode (D-133) trusts what the base branch holds, which only those who
    // may push to it change, and only after refusing every event but a schedule, a start by
    // hand or a push, and every branch but the base (test/integration/github-work.test.ts).
    const ROOT = join(import.meta.dirname, '..', '..');
    const walk = (dir: string): string[] =>
      fs.readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return walk(path);
        return path.endsWith('.ts') ? [path] : [];
      });
    const granting = ['cli', 'library', 'mcp', 'server']
      .flatMap(walk)
      .filter((path) => /\.grant\(/.test(fs.readFileSync(join(ROOT, path), 'utf8')));
    expect(granting.sort()).toEqual([
      join('cli', 'gates.ts'),
      join('cli', 'github', 'work.ts'),
      join('library', 'conductor', 'demo.ts'),
    ]);
    const work = fs.readFileSync(join(ROOT, 'cli', 'github', 'work.ts'), 'utf8');
    expect(work.match(/\.grant\(/g)).toHaveLength(1);
    expect(work).toMatch(/const EVENTS = new Set\(\['schedule', 'workflow_dispatch', 'push'\]\);/);
    const granted = work.indexOf('.grant(');
    expect(work.indexOf('if (!EVENTS.has(run.event))')).toBeGreaterThan(-1);
    expect(work.indexOf('if (!EVENTS.has(run.event))')).toBeLessThan(granted);
    expect(work.indexOf('if (refBranch(run.ref) !== base)')).toBeGreaterThan(-1);
    expect(work.indexOf('if (refBranch(run.ref) !== base)')).toBeLessThan(granted);
    const demo = fs.readFileSync(join(ROOT, 'library', 'conductor', 'demo.ts'), 'utf8');
    expect(demo.match(/\.grant\(/g)).toHaveLength(1);
    expect(demo).toMatch(/trustStore\(home\)\.grant\(root,/);
  });
});
