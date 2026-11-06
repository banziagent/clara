// The one capped run of the real Claude Code that M5 asks for (CLA-65, D-113), for a person to
// start: the build may not use the owner's sign-in, so it cannot run this itself.
//
//   npm run build
//   node scripts/claude-smoke.mjs          says what it would do, and spends nothing
//   node scripts/claude-smoke.mjs --yes    does it
//
// It makes a throwaway repository with a board under the OS temporary folder, gives Claude Code
// one small ticket through `clara start`, sends the work back once with `clara request-changes`
// and starts it again, so the second run continues the first one's session. Each run is capped
// at 12 turns, $0.40 and 10 minutes, one attempt each: at most $0.80 in all. Then it writes a
// report for docs/EVIDENCE/M5.md. Nothing outside that folder is changed, and Claude Code runs
// with the person's own sign-in and settings, as `clara start` always runs it.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The caps on each of the two runs. */
export const LIMITS = {
  max_turns: 12,
  max_budget_usd: 0.4,
  max_minutes: 10,
  max_attempts: 1,
  daily_budget_usd: 1,
};

const TICKET = {
  title: 'Say what this repository is for',
  description:
    'This repository is a scratch project for trying Clara. Add a short note about it in `work/SMK-1.txt`.',
  criteria: [
    'work/SMK-1.txt exists and says in one sentence what this repository is for.',
    'The note is committed on the run branch.',
  ],
};

const CHANGES = 'Add a second sentence to work/SMK-1.txt that says how you checked it.';

/** The board's check: the note exists, says something, and is not marked broken. */
const CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8').trim();
if (text === '' || text.includes('broken')) process.exit(1);
console.log('the note says: ' + text.split('\\n')[0].slice(0, 80));
`;

/**
 * Runs the smoke test and returns its report. `clara` is how to start Clara (the build by
 * default); `env` is the environment Claude Code is found and run in.
 */
export function smoke({
  clara = { command: process.execPath, args: [join(root, 'dist', 'cli.js')] },
  env = process.env,
  folder = mkdtempSync(join(tmpdir(), 'clara-smoke-')),
  log = (line) => console.log(line),
} = {}) {
  const repo = join(folder, 'repo');
  const home = join(folder, 'home');
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  const runEnv = { ...env, CLARA_HOME: home, NO_COLOR: '1' };

  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: runEnv }).trim();
  /** Runs Clara in the repository; returns its exit code and what it printed. */
  const run = (args) => {
    const done = spawnSync(clara.command, [...clara.args, ...args], {
      cwd: repo,
      env: runEnv,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (done.error) throw done.error;
    return { code: done.status, out: done.stdout.trim(), err: done.stderr.trim() };
  };
  const ok = (args) => {
    const done = run(args);
    if (done.code !== 0) {
      throw new Error(`clara ${args.join(' ')} exited ${done.code}: ${done.err || done.out}`);
    }
    return done.out;
  };

  log(`Board: ${repo}`);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Clara smoke test');
  git('config', 'user.email', 'smoke@example.invalid');
  writeFileSync(join(repo, 'README.md'), '# Scratch\n\nA throwaway project for trying Clara.\n');
  writeFileSync(join(repo, 'check.mjs'), CHECK);
  git('add', '.');
  git('commit', '-q', '-m', 'Start the scratch project');

  ok(['init', '--yes', '--key', 'SMK']);
  ok(['config', 'routing', JSON.stringify([{ agent: 'claude' }])]);
  ok([
    'config',
    'checks',
    JSON.stringify([{ name: 'note', run: `"${process.execPath}" check.mjs` }]),
  ]);
  for (const [key, value] of Object.entries(LIMITS)) {
    ok(['config', `conductor.${key}`, String(value)]);
  }
  ok([
    'add',
    TICKET.title,
    '-d',
    TICKET.description,
    ...TICKET.criteria.flatMap((line) => ['--criteria', line]),
  ]);
  ok(['trust', '--yes']);

  const agents = JSON.parse(ok(['agents', '--json']));
  const claude = agents.adapters.find((adapter) => adapter.id === 'claude');
  const detection = claude?.detection ?? { installed: false };
  if (!detection.installed) return { ready: false, why: 'Claude Code is not installed here.' };
  if (detection.signedIn === false) {
    return { ready: false, why: 'Claude Code is not signed in here. Run `claude` and sign in.' };
  }

  log(`Claude Code ${detection.version ?? '(version unknown)'}: starting SMK-1.`);
  const first = JSON.parse(run(['start', 'SMK-1', '--json']).out);
  log(`First run: ${first.run.outcome}. ${first.run.reason ?? ''}`.trim());
  let second;
  if (first.run.outcome === 'review') {
    ok(['request-changes', 'SMK-1', CHANGES]);
    log('Sent back with a note; starting SMK-1 again.');
    second = JSON.parse(run(['start', 'SMK-1', '--json']).out);
    log(`Second run: ${second.run.outcome}. ${second.run.reason ?? ''}`.trim());
  }

  const branch = first.run.branch;
  const commits = git('log', '--format=%h %s', `main..${branch}`);
  const logs = [first, second]
    .filter((each) => each !== undefined)
    .map((each) => run(['logs', each.run.id]).out);
  return { ready: true, version: detection.version, first, second, commits, logs, repo };
}

const money = (value) => `$${value.toFixed(4)}`;

function describeRun(name, run) {
  const gates = run.attempts.flatMap((attempt) =>
    attempt.gates.map((gate) => `${gate.name} ${gate.passed ? 'passed' : 'failed'}`),
  );
  return [
    `### ${name}`,
    '',
    `- Outcome: ${run.outcome}. ${run.reason ?? ''}`.trimEnd(),
    `- Attempts: ${run.attempts.length}; checks: ${gates.join(', ') || 'none ran'}.`,
    `- Turns ${run.usage.turns}, tokens in ${run.usage.input_tokens} and out ${run.usage.output_tokens}, spend ${money(run.usage.cost_usd)}; the session's own total ${money(run.session_cost_usd)}.`,
    `- Session: ${run.session === null ? 'none reported' : 'reported'}.`,
  ];
}

/** The report, in Markdown, for docs/EVIDENCE/M5.md. */
export function report(result, date = new Date()) {
  if (!result.ready) return `Not run: ${result.why}`;
  const { first, second } = result;
  const lines = [
    `## The real Claude Code run (${date.toISOString().slice(0, 10)})`,
    '',
    `Claude Code ${result.version ?? '(version unknown)'}, through \`clara start\`, guarded, capped at ${LIMITS.max_turns} turns, $${LIMITS.max_budget_usd} and ${LIMITS.max_minutes} minutes a run.`,
    '',
    ...describeRun('First run', first.run),
    '',
  ];
  if (second !== undefined) {
    const resumed = second.run.session !== null && second.run.session === first.run.session;
    lines.push(
      ...describeRun('Second run, after `clara request-changes`', second.run),
      `- Continued the first run's session: ${resumed ? 'yes' : 'no'}.`,
      '',
    );
  }
  lines.push('### Commits on the run branch', '', '```', result.commits || '(none)', '```', '');
  result.logs.forEach((text, index) => {
    lines.push(`### \`clara logs\`, run ${index + 1}`, '', '```', text, '```', '');
  });
  return lines.join('\n');
}

/** Whether the smoke test passed: each run reached review with its checks passing. */
export function passed(result) {
  if (!result.ready) return false;
  const runs = [result.first, result.second];
  return runs.every((each) => each !== undefined && each.run.outcome === 'review');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = join(root, 'dist', 'cli.js');
  if (!existsSync(cli)) {
    console.error('dist/cli.js is missing. Run `npm run build` first.');
    process.exit(1);
  }
  if (!process.argv.includes('--yes')) {
    console.log(
      [
        'This runs the real Claude Code twice, on your own sign-in, in a throwaway repository',
        `under ${tmpdir()}. Each run is capped at ${LIMITS.max_turns} turns, $${LIMITS.max_budget_usd} and ${LIMITS.max_minutes} minutes.`,
        'Run it again with --yes to start.',
      ].join('\n'),
    );
    process.exit(0);
  }
  const result = smoke();
  const text = report(result);
  if (result.ready) {
    const file = join(dirname(result.repo), 'report.md');
    writeFileSync(file, `${text}\n`);
    console.log(`\n${text}\nReport written to ${file}`);
  } else console.error(text);
  process.exit(passed(result) ? 0 : 1);
}
