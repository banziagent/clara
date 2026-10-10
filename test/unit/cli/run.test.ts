import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { findCommand } from '../../../cli/commands.js';
import { type CliIO, inCommandTerms, run } from '../../../cli/run.js';
import { ClaraError, fail } from '../../../library/errors.js';
import { VERSION } from '../../../library/version.js';
import { tempDir } from '../../helpers/tmp.js';

function io(): CliIO & { out: string; err: string } {
  const capture = {
    out: '',
    err: '',
    stdout(text: string) {
      capture.out += text;
    },
    stderr(text: string) {
      capture.err += text;
    },
    env: {},
    cwd: process.cwd(),
    isTTY: false,
  };
  return capture;
}

describe('clara', () => {
  // `clara` on its own was help until the home screen existed. D4 makes it the home screen:
  // with no board here it says so and how to make one, and exits 0.
  it('shows the home screen for [] and says how to set up a board', async () => {
    const capture = io();
    capture.cwd = tempDir('clara-run-');
    expect(await run([], capture)).toBe(0);
    expect(capture.out).toContain('There is no Clara board here.');
    expect(capture.out).toContain('clara init');
    expect(capture.err).toBe('');
  });

  it.each([[['help']], [['--help']], [['-h']]])('prints help for %j and exits 0', async (argv) => {
    const capture = io();
    expect(await run(argv, capture)).toBe(0);
    expect(capture.out).toContain(`clara ${VERSION}`);
    expect(capture.err).toBe('');
  });

  it.each([[['--version']], [['-v']], [['-V']], [['--version', '--json']]])(
    'prints the version for %j',
    async (argv) => {
      const capture = io();
      expect(await run(argv, capture)).toBe(0);
      expect(capture.out).toContain(VERSION);
    },
  );

  it('exits 2 on an unknown command and says how to get help', async () => {
    const capture = io();
    expect(await run(['no-such-command'], capture)).toBe(2);
    expect(capture.out).toBe('');
    expect(capture.err).toContain('Unknown command "no-such-command"');
    expect(capture.err).toContain('clara --help');
  });
});

describe('the test sandbox', () => {
  it('keeps tests out of the real home directory', () => {
    expect(homedir()).toContain('clara-test-');
    expect(process.env.CLARA_HOME).toContain('clara-test-');
    expect(process.env.GIT_CONFIG_GLOBAL).toContain('clara-test-');
  });

  it('refuses requests that would leave this machine', async () => {
    expect(() => fetch('https://api.github.com/zen')).toThrow(/never touch the network/);
  });
});

// Regression (CLA-42): a bad value said "ticket.create: due: must be a date", naming the
// operation and its field, and sent the person to `clara help` instead of the command's own.
describe("an operation refusing its input, in the command's words", () => {
  const add = findCommand('add') ?? expect.fail('no add command');
  const refused = (path: string, message: string, operation = 'ticket.create') =>
    fail('INVALID_INPUT', `${operation}: ${path}: ${message}.`, 'Fix those fields.', {
      operation,
      issues: [{ path, message }],
    });
  const said = (error: unknown) => {
    expect(error).toBeInstanceOf(ClaraError);
    const { message, hint, kind, exitCode, details } = error as ClaraError;
    return { message, hint, kind, exitCode, details };
  };

  it("names the flag or the argument the person typed, and the command's help", () => {
    const due = refused('due', 'must be a date such as 2026-12-01');
    expect(said(inCommandTerms(due, add, { title: 'X', due: '2026-02-30' }))).toEqual({
      message: '--due: must be a date such as 2026-12-01.',
      hint: '`clara add --help` says what each takes.',
      kind: 'usage',
      exitCode: 2,
      // The details keep the operation's own names, for scripts that read them.
      details: due.details,
    });
    const title = refused('title', 'must be at most 200 characters');
    expect(said(inCommandTerms(title, add, { title: 'x'.repeat(201) })).message).toBe(
      '<title>: must be at most 200 characters.',
    );
  });

  it('counts the values of a list from one, and keeps deeper places', () => {
    const label = refused('labels.2', 'must be a label such as auth');
    expect(said(inCommandTerms(label, add, { title: 'X', labels: ['a', 'b', '!'] })).message).toBe(
      '--labels, value 3: must be a label such as auth.',
    );
    const deep = refused('labels.2.name', 'is wrong');
    expect(said(inCommandTerms(deep, add, { title: 'X', labels: [] })).message).toBe(
      '--labels 2.name: is wrong.',
    );
  });

  it("renames only what was typed, and keeps the rest in the operation's words", () => {
    const both = fail('INVALID_INPUT', 'ticket.create: two problems.', 'Fix those fields.', {
      operation: 'ticket.create',
      issues: [
        { path: 'points', message: 'must not be negative' },
        { path: 'status', message: 'must be todo' },
      ],
    });
    expect(said(inCommandTerms(both, add, { title: 'X', points: -1 })).message).toBe(
      '--points: must not be negative; status: must be todo.',
    );
  });

  it('passes on what it cannot say better, as it is', () => {
    const untyped = refused('status', 'must be todo');
    expect(inCommandTerms(untyped, add, { title: 'X' })).toBe(untyped);
    const other = refused('due', 'must be a date', 'ticket.update');
    expect(inCommandTerms(other, add, { due: 'soon' })).toBe(other);
    const notFound = fail('NOT_FOUND', 'There is no ticket WEB-9.', 'Check the id.', {
      operation: 'ticket.create',
      issues: [{ path: 'due', message: 'x' }],
    });
    expect(inCommandTerms(notFound, add, { due: 'x' })).toBe(notFound);
    const plain = new Error('disk full');
    expect(inCommandTerms(plain, add, { due: 'x' })).toBe(plain);
    const noIssues = fail('INVALID_INPUT', 'There is no setting "x".', 'Run `clara config`.', {
      key: 'x',
    });
    const config = findCommand('config') ?? expect.fail('no config command');
    expect(inCommandTerms(noIssues, config, { key: 'x' })).toBe(noIssues);
  });
});
