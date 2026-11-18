/**
 * Shell completion. The scripts for bash, zsh and fish are thin: each hands the words typed
 * so far to `clara __complete` and offers what it prints, one candidate per line. So all
 * three shells complete the same commands, flags, choices and ticket ids, from the same
 * table the CLI itself runs on, and nothing here can drift from it.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TICKETS_DIR } from '../library/format/paths.js';
import type { Flag } from './args.js';
import { COMMANDS, type CommandSpec, findCommand, PARENTS } from './commands.js';
import { commandFlags } from './flags.js';

export const SHELLS = ['bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

/** The global flags, as typed, and whether each takes a value. */
const GLOBAL_FLAGS: [string, boolean][] = [
  ['--json', false],
  ['--as', true],
  ['--quiet', false],
  ['-q', false],
  ['--no-color', false],
  ['--color', false],
  ['-C', true],
  ['--help', false],
  ['-h', false],
];

/** Input fields whose value is a ticket. */
const TICKET_FIELDS = new Set(['id', 'target', 'ticket', 'parent', 'epic', 'depends_on']);

/** The ids of the tickets on the board, from the names of their files. Nothing is parsed. */
function ticketIds(boardDir: string | undefined): string[] {
  if (boardDir === undefined) return [];
  try {
    return readdirSync(join(boardDir, TICKETS_DIR))
      .filter((name) => /^[A-Z][A-Z0-9]*-[0-9]+\.md$/.test(name))
      .map((name) => name.slice(0, -3))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  } catch {
    return [];
  }
}

function topWords(): string[] {
  const words = new Set<string>(['help']);
  for (const command of COMMANDS) {
    words.add(command.name.split(' ')[0] as string);
    for (const alias of command.aliases ?? []) words.add(alias);
  }
  return [...words].sort();
}

/** What a value of `key` can be: its choices, or ticket ids. */
function valuesFor(key: string, flag: Flag | undefined, boardDir: string | undefined): string[] {
  if (flag?.choices !== undefined) return flag.choices;
  if (key === 'shell') return [...SHELLS];
  if (TICKET_FIELDS.has(key)) return ticketIds(boardDir);
  return [];
}

function findFlag(flags: readonly Flag[], word: string): Flag | undefined {
  if (word.startsWith('--')) {
    const name = word.slice(2).split('=')[0];
    return flags.find((flag) => flag.name === name || `no-${flag.name}` === name);
  }
  return flags.find((flag) => flag.short !== undefined && `-${flag.short}` === word);
}

/**
 * The words that could come next. `words` is what was typed after `clara`, and its last
 * word is the one being completed, empty when the cursor stands after a space. Candidates
 * start with that word. Never throws: a completion that fails offers nothing.
 */
export function completeWords(words: readonly string[], boardDir?: string): string[] {
  const current = words.at(-1) ?? '';
  const typed = words.slice(0, -1);
  const starting = (candidates: Iterable<string>): string[] =>
    [...new Set(candidates)].filter((candidate) => candidate.startsWith(current));

  // Global flags may stand anywhere; they and their values are not part of the command.
  const rest: string[] = [];
  for (let index = 0; index < typed.length; index++) {
    const word = typed[index] as string;
    if (word.startsWith('--as=')) continue;
    const global = GLOBAL_FLAGS.find(([name]) => name === word);
    if (global !== undefined) {
      if (global[1]) {
        if (index === typed.length - 1) return []; // completing the value of --as or -C
        index++;
      }
      continue;
    }
    rest.push(word);
  }
  const globals = GLOBAL_FLAGS.map(([name]) => name).filter((name) => name.startsWith('--'));

  const [first, second] = rest;
  if (first === undefined) {
    return starting(current.startsWith('-') ? globals : topWords());
  }
  let spec: CommandSpec | undefined;
  let after: string[];
  const subcommands = (parent: string): string[] =>
    COMMANDS.filter((command) => command.name.startsWith(`${parent} `)).map((command) =>
      command.name.slice(parent.length + 1),
    );
  if (PARENTS.includes(first)) {
    const subs = COMMANDS.filter((command) => command.name.startsWith(`${first} `));
    // `clara plan --<tab>` offers the flags of `clara plan` itself.
    if (second === undefined && !(current.startsWith('-') && findCommand(first) !== undefined)) {
      const tails = subcommands(first);
      // `release` is also the ticket command `clara release 12`; `plan` takes no ticket.
      const takesId = findCommand(first)?.args?.some((arg) => arg.key === 'id') === true;
      const own = takesId ? ticketIds(boardDir) : [];
      return starting(current.startsWith('-') ? globals : [...tails, ...own]);
    }
    spec = subs.find((command) => command.name === `${first} ${second}`);
    after = rest.slice(2);
    if (spec === undefined) {
      spec = findCommand(first);
      after = rest.slice(1);
    }
  } else {
    spec = first === 'help' ? undefined : findCommand(first);
    after = rest.slice(1);
    if (first === 'help') {
      // `clara help sprint create` is help for a subcommand, so offer those after a parent.
      if (after.length === 0) return starting(topWords());
      if (after.length === 1 && PARENTS.includes(after[0] as string)) {
        return starting(subcommands(after[0] as string));
      }
    }
  }
  if (spec === undefined) return [];

  const flags = commandFlags(spec);
  const previous = after.at(-1);
  const previousFlag = previous === undefined ? undefined : findFlag(flags, previous);
  if (previousFlag !== undefined && previousFlag.kind !== 'switch' && !previous?.includes('=')) {
    return starting(valuesFor(previousFlag.key, previousFlag, boardDir));
  }
  if (current.startsWith('-')) {
    const names = flags.flatMap((flag) =>
      flag.kind === 'switch' && flag.nullable
        ? [`--${flag.name}`, `--no-${flag.name}`]
        : [`--${flag.name}`],
    );
    return starting([...names, ...globals]);
  }

  // Which positional the cursor stands on: count the words that are not flags or their values.
  let count = 0;
  for (let index = 0; index < after.length; index++) {
    const word = after[index] as string;
    if (word === '--') continue;
    const flag = findFlag(flags, word);
    if (flag !== undefined) {
      if (flag.kind !== 'switch' && !word.includes('=')) index++;
      continue;
    }
    count++;
  }
  const positionals = spec.args ?? [];
  const last = positionals.at(-1);
  const positional = positionals[count] ?? (last?.rest ? last : undefined);
  if (positional === undefined || positional.rest) return [];
  const flag = flags.find((candidate) => candidate.key === positional.key);
  return starting(valuesFor(positional.key, flag, boardDir));
}

const BASH = `# Clara completion for bash.
# Load it in this shell:   source <(clara completion bash)
# Load it in every shell:  clara completion bash >> ~/.bashrc
_clara_complete() {
  local IFS=$'\\n'
  local program="\${COMP_WORDS[0]}"
  COMPREPLY=($("$program" __complete "\${COMP_WORDS[@]:1:COMP_CWORD}" 2>/dev/null))
}
complete -o default -F _clara_complete clara clara-ipm
`;

const ZSH = `#compdef clara clara-ipm
# Clara completion for zsh.
# Save it as _clara in a folder on your fpath:  clara completion zsh > "\${fpath[1]}/_clara"
# Or load it in this shell:                     source <(clara completion zsh)
_clara() {
  local -a candidates
  local output
  output="$("$words[1]" __complete "\${(@)words[2,CURRENT]}" 2>/dev/null)"
  [[ -n $output ]] && candidates=("\${(@f)output}")
  if (( \${#candidates} )); then
    compadd -- "\${candidates[@]}"
  else
    _files
  fi
}
if [[ \${zsh_eval_context[-1]} == loadautofunc ]]; then
  _clara "$@"
else
  compdef _clara clara clara-ipm
fi
`;

const FISH = `# Clara completion for fish.
# Save it:  clara completion fish > ~/.config/fish/completions/clara.fish
function __clara_complete
    set -l words (commandline -opc)
    set -l program $words[1]
    set -e words[1]
    $program __complete $words (commandline -ct) 2>/dev/null
end
complete -c clara -f -a '(__clara_complete)'
complete -c clara-ipm -f -a '(__clara_complete)'
`;

/** The completion script for `shell`. */
export function completionScript(shell: Shell): string {
  return { bash: BASH, zsh: ZSH, fish: FISH }[shell];
}
