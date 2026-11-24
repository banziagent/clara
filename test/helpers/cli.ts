/**
 * Runs the CLI in-process against a folder of its own, the way a person would type it, with
 * a fixed clock, a fixed person, no real editor and no real terminal unless a test asks. An
 * agent `clara start` starts is the fake agent (E1), which reaches the board through `clara
 * mcp` run from source; FAKE_AGENT_MODE in a command's env says what it does.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import type { ChatSpawn } from '../../cli/chat.js';
import { type CliIO, run } from '../../cli/run.js';
import type { AgentAdapter } from '../../library/conductor/adapter.js';
import { customAdapter } from '../../library/conductor/adapters/custom.js';
import { type FixedEnv, fixedEnv } from '../../library/env.js';
import {
  claraFromSource,
  DEMO_TEMPLATE,
  demoAgentFromSource,
  fakeClaude,
  fakeGh,
  WORKFLOW_TEMPLATES,
} from './agents.js';
import { sharedTempDir, tempDir } from './tmp.js';

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

export interface CliOptions {
  /** Pretend input and output are a terminal. */
  tty?: boolean;
  /** Extra environment variables. */
  env?: Record<string, string | undefined>;
  /** Run in this folder instead of the board's. */
  cwd?: string;
  /**
   * For a command that runs until stopped, like `clara serve`: called once it is running,
   * with what it has printed so far; the command stops when this resolves.
   */
  until?: (printed: () => string) => Promise<void>;
  /** Links `clara serve --open` asked a browser to open. */
  browsed?: string[];
  /** A browser that fails to start, with this message, for `clara serve --open`. */
  browserFails?: string;
  /** What standard input holds, for a command that reads it, like `clara idea --from -`. */
  stdin?: string;
  /**
   * The built web app `clara export --static` copies. Without it there is none, whatever this
   * checkout has built, so a test never depends on `npm run build` having run.
   */
  webBuild?: string;
  /**
   * The agents Clara may start, instead of the fake Claude Code and a custom agent: for a test
   * of an agent that differs from those, such as one that loads files of the checkout itself.
   */
  agents?: () => AgentAdapter[];
  /**
   * Stands in for Claude Code when `clara start` opens a chat. Default: records the chat in
   * `chats` and exits 0 at once, so no test starts the real program.
   */
  chat?: (spec: ChatSpawn) => Promise<number>;
}

export interface CliSession {
  /** The folder Clara runs in: the repository root. */
  dir: string;
  clock: FixedEnv;
  /** Lines typed at the next questions, in order. */
  answers: string[];
  /** The questions Clara asked. */
  asked: string[];
  /** Programs `clara open` started. */
  launched: { command: string; args: string[] }[];
  /** Chats `clara start` opened, when the test gave no stand-in of its own. */
  chats: ChatSpawn[];
  clara(args: readonly string[], options?: CliOptions): Promise<CliResult>;
  /** Runs Clara and fails the test unless it exits 0. Returns what it printed. */
  ok(args: readonly string[], options?: CliOptions): Promise<string>;
  /** A file under `.clara`. */
  file(path: string): string;
  git(...args: string[]): string;
}

export interface CliSessionOptions {
  /** Make the folder a git repository with one commit. */
  git?: boolean;
  /** Keep the folder past the current test; for a `beforeAll`. Remove it with `removeDir`. */
  shared?: boolean;
}

export function cliSession(options: CliSessionOptions = {}): CliSession {
  const dir = options.shared === true ? sharedTempDir('clara-cli-') : tempDir('clara-cli-');
  const clock = fixedEnv();
  const answers: string[] = [];
  const asked: string[] = [];
  const launched: { command: string; args: string[] }[] = [];
  const chats: ChatSpawn[] = [];
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (options.git === true) {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Ada Lovelace');
    git('config', 'user.email', 'ada@example.com');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '-q', '--allow-empty', '-m', 'start');
  }

  const clara = async (args: readonly string[], opts: CliOptions = {}): Promise<CliResult> => {
    const result: CliResult = { code: -1, out: '', err: '' };
    const tty = opts.tty === true;
    const io: CliIO = {
      stdout: (text) => {
        result.out += text;
      },
      stderr: (text) => {
        result.err += text;
      },
      env: { CLARA_HOME: process.env.CLARA_HOME, PATH: process.env.PATH, ...opts.env },
      cwd: opts.cwd ?? dir,
      isTTY: tty,
      columns: 100,
      clock,
      gitName: () => 'Ada Lovelace',
      loginName: () => 'ada',
      webBuild: () => opts.webBuild,
      agents: opts.agents ?? (() => [fakeClaude(), customAdapter()]),
      gh: fakeGh,
      self: claraFromSource,
      demo: () => ({ agent: demoAgentFromSource(), template: DEMO_TEMPLATE }),
      workflows: () => WORKFLOW_TEMPLATES,
      launch: (command, launchArgs) => {
        launched.push({ command, args: launchArgs });
        return 0;
      },
      chat:
        opts.chat ??
        (async (spec) => {
          chats.push(spec);
          return 0;
        }),
      ask: tty
        ? async (question) => {
            asked.push(question);
            return answers.shift();
          }
        : undefined,
      ...(opts.until === undefined
        ? {}
        : { until: () => (opts.until as NonNullable<CliOptions['until']>)(() => result.out) }),
      ...(opts.stdin === undefined
        ? {}
        : {
            streams: () => ({
              stdin: Readable.from([Buffer.from(opts.stdin as string)]),
              stdout: new PassThrough(),
              interactive: false,
            }),
          }),
      ...(opts.browsed === undefined
        ? {}
        : {
            browse: async (url: string) => {
              opts.browsed?.push(url);
            },
          }),
      ...(opts.browserFails === undefined
        ? {}
        : {
            browse: async () => {
              throw new Error(opts.browserFails);
            },
          }),
    };
    result.code = await run([...args], io);
    return result;
  };

  return {
    dir,
    clock,
    answers,
    asked,
    launched,
    chats,
    clara,
    async ok(args, opts) {
      const result = await clara(args, opts);
      if (result.code !== 0) {
        throw new Error(
          `clara ${args.join(' ')} exited ${result.code}\n${result.out}\n${result.err}`,
        );
      }
      return result.out;
    },
    file: (path) => readFileSync(join(dir, '.clara', path), 'utf8'),
    git,
  };
}
