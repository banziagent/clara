import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { type CliIO, run } from '../../../cli/run.js';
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
