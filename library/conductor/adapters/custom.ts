/**
 * The `custom` adapter (D8, D-108): any agent with a command line, started from a template in
 * its profile, such as `aider --yes --message {prompt}`, so every agent is welcome. What Clara
 * does for it, and what it cannot, is said plainly:
 *
 * - The command comes from the repository, so it runs only once a person on this machine has
 *   trusted it, like the checks (trust.ts).
 * - The template is split into words here and started without a shell. What fills a
 *   placeholder is always one whole word, so nothing in a ticket can become a second command.
 * - Clara cannot hold it to a permission profile: it does what its own flags allow. It works
 *   in its own worktree, within the run's time limit, and its work reaches review only
 *   through the checks, like any agent's. It never reviews, since it cannot be made read-only.
 * - It prints text, not events. Each line is shown as it comes, and a clean exit is its result.
 */
import fs from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type {
  AgentAdapter,
  AgentRequest,
  LineParser,
  ParserContext,
  RunEvent,
  SpawnSpec,
} from '../adapter.js';
import { CUSTOM_ADAPTER } from '../trust.js';

/** The placeholders a template may use, and what fills each. */
export const PLACEHOLDERS = {
  prompt: 'the run’s instructions, then the message to the agent, as one argument',
  prompt_file: 'a file holding the same text, for an agent that reads its prompt from a file',
  ticket: 'the ticket’s id',
  model:
    'the model chosen for the run; with none, a word that is only `{model}` is left out, with the option before it',
} as const;

type Placeholder = keyof typeof PLACEHOLDERS;

/** Characters of one line of output kept as an event. */
const LINE_CHARS = 2000;
/** Characters of the end of the output kept for a failure's reason. */
const TAIL_CHARS = 1500;
/** Characters of the end of stderr kept for it. */
const ERRORS_CHARS = 300;

/**
 * A template's words, split as a shell splits them but without running one: spaces part
 * words; '…' keeps its text as it is; "…" keeps its text, where \" and \\ stand for " and \;
 * outside quotes \ keeps the next character. Nothing is expanded.
 */
export function commandWords(template: string): string[] {
  const words: string[] = [];
  let word = '';
  let inWord = false;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < template.length; index += 1) {
    const char = template[index] as string;
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === '\\' && (template[index + 1] === '"' || template[index + 1] === '\\')) {
        index += 1;
        word += template[index];
      } else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (char === '\\') {
      if (index + 1 >= template.length) throw new Error('The command ends with a lone \\.');
      index += 1;
      word += template[index];
      inWord = true;
    } else if (/\s/.test(char)) {
      if (inWord) words.push(word);
      word = '';
      inWord = false;
    } else {
      word += char;
      inWord = true;
    }
  }
  if (quote !== undefined) throw new Error(`The command has a ${quote} that is never closed.`);
  if (inWord) words.push(word);
  if (words.length === 0) throw new Error('The command is empty.');
  return words;
}

const PLACEHOLDER = /\{([a-z_]+)\}/g;

function placeholdersIn(word: string): string[] {
  return [...word.matchAll(PLACEHOLDER)].map((match) => match[1] as string);
}

/** Why a profile's template cannot run, or undefined when it can. */
export function templateProblem(command: string | undefined): string | undefined {
  if (command === undefined) {
    return 'A custom agent needs a `command` in its profile, such as `aider --yes --message {prompt}`.';
  }
  let words: string[];
  try {
    words = commandWords(command);
  } catch (error) {
    return (error as Error).message;
  }
  const unknown = words.flatMap(placeholdersIn).filter((name) => !(name in PLACEHOLDERS));
  if (unknown.length > 0) {
    const known = Object.keys(PLACEHOLDERS)
      .map((name) => `{${name}}`)
      .join(', ');
    return `The command uses {${unknown[0]}}, which Clara does not fill. It fills ${known}.`;
  }
  if (placeholdersIn(words[0] as string).length > 0) {
    return 'The command must start with the program to run, not a placeholder.';
  }
  return undefined;
}

/** The words with every placeholder filled. A word that is only `{model}` goes when there is none. */
export function fillTemplate(
  words: readonly string[],
  values: { prompt: string; prompt_file: string; ticket: string; model: string | null },
): string[] {
  const out: string[] = [];
  for (const word of words) {
    if (word === '{model}' && values.model === null) {
      // `--model {model}` goes as a whole: the option would otherwise take the next word.
      if (out.length > 1 && (out.at(-1) as string).startsWith('-')) out.pop();
      continue;
    }
    out.push(
      word.replace(PLACEHOLDER, (whole, name: string) => {
        const value = values[name as Placeholder];
        return value === undefined || value === null ? whole : value;
      }),
    );
  }
  return out;
}

/** Whether `program` can be started here: a path that exists, or a name found on `PATH`. */
export function findProgram(
  program: string,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const runnable = (path: string) => {
    try {
      fs.accessSync(path, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
      return fs.statSync(path).isFile();
    } catch {
      return false;
    }
  };
  if (isAbsolute(program) || program.includes('/') || program.includes('\\')) {
    return runnable(program);
  }
  const extensions =
    process.platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((ext) => ext.toLowerCase())]
      : [''];
  return (env.PATH ?? env.Path ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '')
    .some((dir) => extensions.some((ext) => runnable(join(dir, program + ext))));
}

/** Terminal escapes (colour, cursor, titles), then any other control character but a tab. */
const ESCAPES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes.
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Reads a command's plain output: a text event per line, and its exit as the result. */
export function customParser(context: ParserContext): LineParser {
  let tail = '';
  const parse: LineParser = (line) => {
    const text = context.mask(line.replace(ESCAPES, '')).trimEnd();
    if (text.trim() === '') return [];
    tail = `${tail}\n${text}`.slice(-TAIL_CHARS);
    const event: RunEvent = {
      type: 'text',
      text: text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS - 1)}…`,
    };
    return [event];
  };
  parse.end = (exitCode, stderr) => {
    if (exitCode === 0) return [{ type: 'result', ok: true, text: '' }];
    // Its errors, then its last lines, so what a person reads last is what it said last: a
    // question, as its rules ask, or why it stopped.
    const errors = stderr.replace(ESCAPES, ' ').trim().slice(-ERRORS_CHARS);
    const said = tail.trim();
    const text = [
      `Exit code ${exitCode ?? 'none'}.`,
      ...(errors === '' ? [] : [`Its errors: ${errors}`]),
      ...(said === '' ? [] : [`Its last lines: ${said}`]),
    ].join(' ');
    return [{ type: 'result', ok: false, stop: 'error', text }];
  };
  return parse;
}

function spawnSpec(request: AgentRequest): SpawnSpec {
  if (request.permissions === 'read-only') {
    throw new Error('A custom agent cannot be held to read-only, so it is never started as one.');
  }
  const problem = templateProblem(request.command);
  if (problem !== undefined) throw new Error(problem);
  const words = commandWords(request.command as string);
  // The run's rules (told it has no Clara tools), then the message: one text, as the agent
  // has no separate place for instructions.
  const text = `${request.instructions}\n\n---\n\n${request.prompt}`;
  const promptFile = join(request.scratch, 'prompt.md');
  const used = new Set(words.flatMap(placeholdersIn));
  const [command, ...args] = fillTemplate(words, {
    prompt: text,
    prompt_file: promptFile,
    ticket: request.ticket,
    model: request.model,
  }) as [string, ...string[]];
  return {
    command,
    args,
    cwd: request.cwd,
    env: { ...request.env },
    // Given as an argument or a file, the text is not given twice.
    stdin: used.has('prompt') || used.has('prompt_file') ? '' : text,
    files: used.has('prompt_file') ? [{ path: promptFile, content: text }] : [],
  };
}

export function customAdapter(): AgentAdapter {
  return {
    id: CUSTOM_ADAPTER,
    title: 'A command of the board’s own',
    experimental: false,
    capabilities: {
      resume: false,
      stream: true,
      usage: false,
      mcp: false,
      approvalBridge: false,
      structuredOutput: false,
      permissions: false,
    },
    async detect(env, profile) {
      if (profile === undefined || templateProblem(profile.command) !== undefined) {
        return { installed: false };
      }
      const program = commandWords(profile.command as string)[0] as string;
      return { installed: findProgram(program, env) };
    },
    problem: (profile) => templateProblem(profile.command),
    start: spawnSpec,
    resume: () => {
      throw new Error('A custom agent cannot resume a session; the conductor starts it again.');
    },
    parser: customParser,
  };
}
