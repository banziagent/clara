/**
 * Help text, built from the command table and the operations' schemas, so it cannot
 * describe a flag that does not exist. `docs/CLI.md` is generated from the same functions.
 */
import { findOperation } from '../library/ops/registry.js';
import { VERSION } from '../library/version.js';
import type { Flag } from './args.js';
import type { Paint } from './colour.js';
import { COMMANDS, type CommandSpec, findCommand, GROUPS } from './commands.js';
import { commandFlags, GLOBAL_HELP } from './flags.js';
import { table } from './print.js';

/** `clara add <title> [flags]` */
export function synopsis(spec: CommandSpec): string {
  const words = [`clara ${spec.name}`, ...argWords(spec)];
  const positional = new Set((spec.args ?? []).map((arg) => arg.key));
  const flags = commandFlags(spec).filter((flag) => !positional.has(flag.key));
  // A flag the command cannot run without is part of how to call it, not one of the options.
  for (const flag of flags) if (flag.required) words.push(`--${flag.name}${valueHint(flag)}`);
  if (flags.some((flag) => !flag.required)) words.push('[flags]');
  return words.join(' ');
}

function argWords(spec: CommandSpec): string[] {
  return (spec.args ?? []).map((arg) => {
    const name = `${arg.key.replaceAll('_', '-')}${arg.rest ? '...' : ''}`;
    return arg.optional ? `[${name}]` : `<${name}>`;
  });
}

/** What a command does, in one line. */
export function summaryOf(spec: CommandSpec): string {
  if (spec.summary !== undefined) return spec.summary;
  const op = spec.op === undefined ? undefined : findOperation(spec.op);
  return op?.title ?? '';
}

/** How a command is called, in the list of every command: its name and its arguments. */
function usageWords(spec: CommandSpec): string {
  return [spec.name, ...argWords(spec)].join(' ');
}

/**
 * Two columns, the names and what they do. Nothing is cut: a long line wraps in the terminal.
 * (Help cut the name column when a description was long, so `--change` showed as `--cha…`.)
 */
export function helpTable(rows: string[][]): string[] {
  return table(rows, Number.POSITIVE_INFINITY, 1);
}

export function mainHelp(p: Paint): string[] {
  const lines = [
    `${p.bold('clara')} ${VERSION}`,
    'Project management for software teams that work with coding agents.',
    '',
    `${p.bold('Usage')}  clara <command> [arguments] [flags]`,
    '       clara on its own shows what needs you, what is in progress and what is ready.',
  ];
  for (const group of GROUPS) {
    const commands = COMMANDS.filter((command) => command.group === group);
    if (commands.length === 0) continue;
    lines.push('', p.bold(group));
    const rows = commands.map((command) => [`  ${usageWords(command)}`, summaryOf(command)]);
    lines.push(...helpTable(rows));
  }
  lines.push('', p.bold('Global flags'));
  lines.push(...helpTable(GLOBAL_HELP.map(([flag, text]) => [`  ${flag}`, text])));
  lines.push(
    '',
    'Ticket ids can be written 12, gen-12 or GEN-12.',
    `Run ${p.bold('clara help <command>')} for its flags and examples.`,
  );
  return lines;
}

/** `clara sprint`: the commands under one word. */
export function groupHelp(p: Paint, parent: string): string[] {
  const commands = COMMANDS.filter((command) => command.name.startsWith(`${parent} `));
  const own = findCommand(parent);
  const rows = [...(own ? [own] : []), ...commands].map((command) => [
    `  ${usageWords(command)}`,
    summaryOf(command),
  ]);
  return [
    `${p.bold(`clara ${parent}`)} <command>`,
    '',
    ...helpTable(rows),
    '',
    `Run ${p.bold(`clara help ${parent} <command>`)} for its flags and examples.`,
  ];
}

/** What help says about a list of sentences, which is never split at commas. */
export const WHOLE_NOTE = 'Repeat the flag for each one.';

/**
 * How a flag is written on the command line, beyond what its field means: a list is split
 * at commas, or repeated when its items are sentences, and `none` clears a field that can be
 * empty. Field descriptions leave this out, since over MCP the same field is a JSON value.
 */
export function spelling(flag: Flag): string[] {
  const notes: string[] = [];
  if (flag.kind === 'list') notes.push(flag.whole ? WHOLE_NOTE : 'Separate them with commas.');
  if (flag.nullable) notes.push('none clears it.');
  return notes;
}

/** What a flag's value looks like in help: ` <text>`, ` <n>`, or nothing for a switch. */
export function valueHint(flag: Flag): string {
  switch (flag.kind) {
    case 'switch':
      return '';
    case 'list':
      return flag.whole ? ' <text>' : flag.item ? ' <n,...>' : ' <a,b,...>';
    case 'number':
    case 'integer':
      return ' <n>';
    case 'json':
      return ' <value>';
    default:
      return flag.choices ? ` <${flag.name}>` : ' <text>';
  }
}

/** The help of one command: what it does, how to call it, its flags and examples. */
export function commandHelp(p: Paint, spec: CommandSpec): string[] {
  const op = spec.op === undefined ? undefined : findOperation(spec.op);
  const lines = [p.bold(summaryOf(spec)), '', `  ${synopsis(spec)}`];
  if (spec.aliases?.length)
    lines.push(`  ${p.dim(`Also: ${spec.aliases.map((a) => `clara ${a}`).join(', ')}`)}`);
  const description = spec.description ?? op?.description;
  if (description !== undefined) lines.push('', description);
  const positional = new Set((spec.args ?? []).map((arg) => arg.key));
  const flags = commandFlags(spec).filter((flag) => !positional.has(flag.key));
  if (flags.length > 0) {
    lines.push('', p.bold('Flags'));
    const rows = flags.map((flag) => {
      const name = `${flag.short ? `-${flag.short}, ` : '    '}--${flag.name}${valueHint(flag)}`;
      const notes = [flag.description ?? '', ...spelling(flag)];
      if (flag.required) notes.push('Required.');
      return [`  ${name}`, notes.filter((note) => note !== '').join(' ')];
    });
    lines.push(...helpTable(rows));
  }
  if (spec.examples?.length) {
    lines.push('', p.bold('Examples'), ...spec.examples.map((example) => `  ${example}`));
  }
  // `clara plan` is a command and also the word before `plan show`, `plan apply` and the rest.
  const under = COMMANDS.filter((command) => command.name.startsWith(`${spec.name} `));
  if (under.length > 0) {
    lines.push(
      '',
      p.bold('Commands under it'),
      ...helpTable(under.map((command) => [`  ${usageWords(command)}`, summaryOf(command)])),
    );
  }
  lines.push('', p.dim('Every command also takes --json, --as, --quiet, --no-color and -C.'));
  return lines;
}
