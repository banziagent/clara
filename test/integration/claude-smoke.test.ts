/**
 * scripts/claude-smoke.mjs, the one real Claude Code run a person starts (CLA-65, D-113), run
 * here against the fake agent in Claude Code's place: what it builds, the caps it sets, the two
 * runs it makes and the report it writes, with nothing spent.
 */
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script, type-checked by the scripts gate, not this project.
import { LIMITS, passed, report, smoke } from '../../scripts/claude-smoke.mjs';
import { claraFromSource, FAKE_AGENT } from '../helpers/agents.js';
import { tempDir } from '../helpers/tmp.js';

interface SmokeRun {
  run: {
    outcome: string;
    session: string | null;
    usage: { turns: number; cost_usd: number };
    attempts: { gates: { name: string; passed: boolean }[] }[];
  };
}
interface SmokeResult {
  ready: boolean;
  why?: string;
  version?: string;
  first?: SmokeRun;
  second?: SmokeRun;
  commits?: string;
  logs?: string[];
}

/**
 * A folder with `claude` in it that is the fake agent, for the front of PATH: a shell script, or
 * on Windows a `.cmd` script, as npm installs one there, which Clara starts through cmd.exe.
 */
function fakeClaudeOnPath(): string {
  const bin = tempDir('clara-smoke-bin-');
  if (process.platform === 'win32') {
    writeFileSync(
      join(bin, 'claude.cmd'),
      `@echo off\r\n"${process.execPath}" "${FAKE_AGENT}" %*\r\n`,
    );
    return bin;
  }
  // What `clara agents` asks is answered by the script itself, as the fake agent answers it,
  // since starting node twice more can outlast detection's ten seconds while the whole suite
  // runs under coverage, and the smoke then finds no Claude Code. Runs start the fake agent.
  const auth = JSON.stringify({
    authMethod: 'claude.ai',
    email: 'ada@example.com',
    orgName: "Ada's Org",
  })
    .slice(1)
    // An apostrophe inside sh's single quotes is written '\'': close, a quoted one, reopen.
    .replaceAll("'", "'\\''");
  const shim = join(bin, 'claude');
  writeFileSync(
    shim,
    [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then echo "9.9.9-fake (Claude Code)"; exit 0; fi',
      'if [ "$1" = "auth" ] && [ "$2" = "status" ]; then',
      `  if [ -n "\${FAKE_AGENT_SIGNED_OUT+set}" ]; then echo '{"loggedIn":false,${auth}'; exit 1; fi`,
      `  echo '{"loggedIn":true,${auth}'; exit 0`,
      'fi',
      `exec "${process.execPath}" "${FAKE_AGENT}" "$@"`,
      '',
    ].join('\n'),
  );
  chmodSync(shim, 0o755);
  return bin;
}

function env(extra: Record<string, string> = {}): Record<string, string | undefined> {
  return {
    ...process.env,
    PATH: `${fakeClaudeOnPath()}${delimiter}${process.env.PATH ?? ''}`,
    FAKE_AGENT_MODE: 'succeed',
    ...extra,
  };
}

function folder(): string {
  const made = join(tempDir('clara-smoke-'), 'smoke');
  mkdirSync(made);
  return made;
}

const quiet = (): void => {};

describe('scripts/claude-smoke.mjs', { timeout: 240_000 }, () => {
  it('runs the ticket, sends it back once, carries on the same session, and reports it', () => {
    const result = smoke({
      clara: claraFromSource(),
      env: env(),
      folder: folder(),
      log: quiet,
    }) as SmokeResult;
    expect(result.ready).toBe(true);
    expect(result.version).toBe('9.9.9-fake');
    expect(result.first?.run.outcome).toBe('review');
    expect(result.second?.run.outcome).toBe('review');
    expect(result.second?.run.session).toBe(result.first?.run.session);
    expect(result.first?.run.attempts[0]?.gates).toMatchObject([{ name: 'note', passed: true }]);
    expect(result.commits).toContain('SMK-1');
    expect(result.logs).toHaveLength(2);
    expect(passed(result)).toBe(true);

    const text = report(result, new Date('2026-11-18T12:00:00Z')) as string;
    expect(text).toContain('## The real Claude Code run (2026-11-18)');
    expect(text).toContain(`capped at ${LIMITS.max_turns} turns, $${LIMITS.max_budget_usd}`);
    expect(text).toContain("- Continued the first run's session: yes.");
    expect(text).toContain('- Attempts: 1; checks: note passed.');
    // The fake agent's account is never in the report.
    expect(text).not.toContain('ada@example.com');
  });

  it('spends nothing when Claude Code is not signed in', () => {
    const calls = join(tempDir('clara-smoke-log-'), 'calls.jsonl');
    const result = smoke({
      clara: claraFromSource(),
      env: env({ FAKE_AGENT_SIGNED_OUT: '1', FAKE_AGENT_LOG: calls }),
      folder: folder(),
      log: quiet,
    }) as SmokeResult;
    expect(result).toEqual({
      ready: false,
      why: 'Claude Code is not signed in here. Run `claude` and sign in.',
    });
    // The agent was asked only whether it is signed in: no run of it ever started.
    expect(existsSync(calls)).toBe(false);
    expect(passed(result)).toBe(false);
    expect(report(result)).toBe(
      'Not run: Claude Code is not signed in here. Run `claude` and sign in.',
    );
  });

  it('caps each run below a dollar, in one attempt', () => {
    expect(LIMITS.max_budget_usd * 2).toBeLessThan(1);
    expect(LIMITS.max_attempts).toBe(1);
    expect(LIMITS.daily_budget_usd).toBeLessThanOrEqual(1);
  });
});
