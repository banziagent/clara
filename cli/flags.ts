/**
 * The flags of a command: the fields of its operation's input, then the command's own, and
 * the global flags every command takes.
 */
import { findOperation } from '../library/ops/registry.js';
import { inputJsonSchema } from '../library/ops/schema.js';
import { type Flag, flagName, flagsOf, type InputSchema } from './args.js';
import type { CommandSpec } from './commands.js';

export const GLOBAL_HELP = [
  ['--json', 'Print data as JSON.'],
  ['--as <actor>', 'Act as this person, or as agent:<name>.'],
  ['-q, --quiet', 'Print only what was asked for: no hints, no warnings.'],
  ['--no-color', 'No colour. Also off when NO_COLOR is set or output is not a terminal.'],
  ['--color', 'Colour, even when output is not a terminal or NO_COLOR is set.'],
  ['-C <folder>', 'Run as if Clara was started in this folder.'],
  ['-h, --help', 'Show help for a command.'],
] as const;

/** The flags a command takes: its operation's fields, then its own. */
export function commandFlags(spec: CommandSpec): Flag[] {
  const op = spec.op === undefined ? undefined : findOperation(spec.op);
  const flags =
    op === undefined ? [] : flagsOf(inputJsonSchema(op) as InputSchema, spec.shorts ?? {});
  for (const extra of spec.flags ?? []) {
    const flag: Flag = {
      key: extra.key,
      name: flagName(extra.key),
      kind: extra.kind,
      nullable: false,
      required: false,
      description: extra.description,
    };
    if (extra.choices !== undefined) flag.choices = extra.choices;
    if (extra.short !== undefined) flag.short = extra.short;
    flags.push(flag);
  }
  return flags;
}
