import { describe, expect, it } from 'vitest';
import { type Flag, tokenize } from '../../../cli/args.js';
import { paint, plain } from '../../../cli/colour.js';
import { COMMANDS, type CommandSpec, findCommand, GROUPS, PARENTS } from '../../../cli/commands.js';
import { commandFlags, GLOBAL_HELP } from '../../../cli/flags.js';
import {
  commandHelp,
  groupHelp,
  helpTable,
  mainHelp,
  summaryOf,
  synopsis,
} from '../../../cli/help.js';
import { VERSION } from '../../../library/version.js';

const off = paint(false);
const on = paint(true);
const ESC = '\u001b';
const LAST_LINE = 'Every command also takes --json, --as, --quiet, --no-color and -C.';

function spec(name: string): CommandSpec {
  const found = findCommand(name);
  if (found === undefined) throw new Error(`no command ${name}`);
  return found;
}

/** The lines after a heading, up to the next blank line. */
function section(lines: readonly string[], heading: string): string[] {
  const start = lines.indexOf(heading);
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.indexOf('');
  return end === -1 ? rest : rest.slice(0, end);
}

/** The flags a command takes that are not also its positionals: what its help lists. */
function listedFlags(command: CommandSpec): Flag[] {
  const positional = new Set((command.args ?? []).map((arg) => arg.key));
  return commandFlags(command).filter((flag) => !positional.has(flag.key));
}

/** `  -t, --type <type>   epic, story, ...` */
const FLAG_ROW = /^ {2}(?:-(.), | {4})--([a-z0-9-]+)((?: <[^>]+>)?)(?: {2,}(.*))?$/;

/** A value the flag accepts, to show the parser takes what the help shows. */
function sample(flag: Flag): string[] {
  switch (flag.kind) {
    case 'switch':
      return [];
    case 'number':
    case 'integer':
    case 'list':
    case 'json':
      return ['1'];
    default:
      return [flag.choices?.[0] ?? 'x'];
  }
}

describe('mainHelp', () => {
  const lines = mainHelp(off);

  it('starts with the name and version and says how to call clara', () => {
    expect(lines[0]).toBe(`clara ${VERSION}`);
    expect(lines).toContain('Usage  clara <command> [arguments] [flags]');
  });

  it('lists every group as a heading, in order', () => {
    const at = GROUPS.map((group) => lines.indexOf(group));
    for (const index of at) expect(index).toBeGreaterThan(0);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('lists every command under its group, with its arguments and summary, aligned', () => {
    for (const group of GROUPS) {
      const rows = section(lines, group);
      const commands = COMMANDS.filter((command) => command.group === group);
      expect(rows).toHaveLength(commands.length);
      const columns = new Set<number>();
      commands.forEach((command, index) => {
        const row = rows[index] ?? '';
        // The list shows how to call each command, without its flags, required ones too.
        const usage = synopsis(command)
          .replace(/^clara /, '')
          .split(' --')[0]
          ?.replace(/ \[flags\]$/, '');
        expect(row.startsWith(`  ${usage}  `)).toBe(true);
        expect(row.endsWith(summaryOf(command))).toBe(true);
        columns.add(row.length - summaryOf(command).length);
      });
      expect(columns.size).toBe(1);
    }
  });

  it('lists every global flag', () => {
    const rows = section(lines, 'Global flags');
    expect(rows).toHaveLength(GLOBAL_HELP.length);
    GLOBAL_HELP.forEach(([flag, text], index) => {
      expect(rows[index]?.startsWith(`  ${flag}  `)).toBe(true);
      expect(rows[index]?.endsWith(text)).toBe(true);
    });
  });

  it('ends by saying how ids are written and how to get help on a command', () => {
    expect(lines.slice(-2)).toEqual([
      'Ticket ids can be written 12, gen-12 or GEN-12.',
      'Run clara help <command> for its flags and examples.',
    ]);
  });
});

describe('groupHelp', () => {
  it('lists the commands under sprint', () => {
    expect(groupHelp(off, 'sprint')).toEqual([
      'clara sprint <command>',
      '',
      '  sprint create [name...]  Plan a sprint',
      '  sprint edit <id>         Edit a sprint',
      '  sprint start <id>        Start a sprint',
      '  sprint close [id]        Close the active sprint',
      '  sprint show [id]         Show a sprint',
      '  sprint list              List sprints',
      '',
      'Run clara help sprint <command> for its flags and examples.',
    ]);
  });

  it('lists release itself first, as it is also a command of its own', () => {
    const lines = groupHelp(off, 'release');
    expect(lines.slice(0, 3)).toEqual([
      'clara release <command>',
      '',
      '  release <id> [note...]         Release a ticket',
    ]);
    expect(lines.slice(3, 7).map((line) => line.trim().split(/ {2,}/)[0])).toEqual([
      'release create <id> [name...]',
      'release show <id>',
      'release ship <id>',
      'release list',
    ]);
    expect(lines.at(-1)).toBe('Run clara help release <command> for its flags and examples.');
  });

  it('lists every subcommand of every parent', () => {
    for (const parent of PARENTS) {
      const lines = groupHelp(off, parent).join('\n');
      for (const command of COMMANDS.filter((c) => c.name.startsWith(`${parent} `))) {
        expect(lines).toContain(`  ${command.name}`);
        expect(lines).toContain(summaryOf(command));
      }
    }
  });
});

describe('synopsis', () => {
  it('writes required, optional and rest arguments, then [flags] when there are flags', () => {
    expect(synopsis(spec('add'))).toBe('clara add <title...> [flags]');
    // Moving takes a reason now (D-161), so link stands for required arguments with no flags.
    expect(synopsis(spec('move'))).toBe('clara move <id> <to> [flags]');
    expect(synopsis(spec('link'))).toBe('clara link <id> <kind> <target>');
    expect(synopsis(spec('checkpoint'))).toBe('clara checkpoint <id> [handoff...] [flags]');
    expect(synopsis(spec('sprint close'))).toBe('clara sprint close [id] [flags]');
    expect(synopsis(spec('inbox'))).toBe('clara inbox');
    expect(synopsis(spec('undo'))).toBe('clara undo [flags]');
    expect(synopsis(spec('init'))).toBe('clara init [flags]');
  });

  it('names each required flag, and says [flags] exactly when there are others', () => {
    for (const command of COMMANDS) {
      const words = synopsis(command);
      const flags = listedFlags(command);
      expect(words.startsWith(`clara ${command.name}`)).toBe(true);
      for (const flag of flags.filter((candidate) => candidate.required)) {
        expect(words, command.name).toContain(` --${flag.name} <`);
      }
      expect(words.endsWith(' [flags]')).toBe(flags.some((flag) => !flag.required));
    }
    expect(synopsis(spec('block'))).toBe('clara block <id> <reason...> --question <text>');
  });
});

describe('commandHelp', () => {
  it('shows what add does, how to call it, its flags with descriptions, and examples', () => {
    const lines = commandHelp(off, spec('add'));
    expect(lines.slice(0, 3)).toEqual(['Create a ticket', '', '  clara add <title...> [flags]']);
    const flags = section(lines, 'Flags');
    expect(flags).toContain(
      "  -t, --type <type>           epic, story, task, bug, chore or spike. Default: the template's type, or task.",
    );
    expect(flags).toContain(
      "  -p, --priority <priority>   p0 is the most urgent, p3 the least. Default: the template's priority, or p2.",
    );
    expect(
      flags.some((row) => row.startsWith('      --template <text>       A ticket template')),
    ).toBe(true);
    expect(flags.some((row) => row.startsWith('      --points <n>  '))).toBe(true);
    expect(flags.some((row) => row.startsWith('  -l, --labels <a,b,...>  '))).toBe(true);
    expect(flags.some((row) => row.startsWith('      --depends-on <a,b,...>  '))).toBe(true);
    // The title is the positional, so it is not listed again as a flag.
    expect(flags.some((row) => row.includes('--title'))).toBe(false);
    expect(section(lines, 'Examples')).toEqual([
      '  clara add "Send sign-in links by email"',
      '  clara add Fix the flaky upload test -t bug -p p1 -l ci,tests',
      '  clara add "Expire links" --depends-on 12 --points 2',
      '  clara add "Upload fails on large files" --template bug -p p0',
    ]);
    expect(lines.at(-1)).toBe(LAST_LINE);
  });

  it('says when a flag is required', () => {
    const flags = section(commandHelp(off, spec('block')), 'Flags');
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatch(/^ {6}--question <text> {2}.+ Required\.$/);
  });

  it('shows a list of whole numbers as <n,...>', () => {
    const flags = section(commandHelp(off, spec('checkpoint')), 'Flags');
    expect(flags.some((row) => row.startsWith('      --done <n,...>  '))).toBe(true);
    expect(flags.some((row) => row.startsWith('      --undone <n,...>  '))).toBe(true);
  });

  it('names the aliases of a command', () => {
    const lines = commandHelp(off, spec('list'));
    expect(lines.slice(2, 4)).toEqual(['  clara list [query...] [flags]', '  Also: clara ls']);
    expect(commandHelp(off, spec('ls'))).toEqual(lines);
  });

  it('shows the short form of a flag of a command that combines operations', () => {
    const flags = section(commandHelp(off, spec('init')), 'Flags');
    expect(flags).toContain('  -y, --yes                  Take every default without asking.');
  });

  it('never cuts a name or a description, however long', () => {
    // Regression: the name column was the one cut to fit 200 columns, so a flag with a long
    // description showed as `--cha…`.
    const long = 'Takes back the change named. '.repeat(10).trim();
    expect(
      helpTable([
        ['      --change <text>', long],
        ['  -y, --yes', 'Short.'],
      ]),
    ).toEqual([`      --change <text>  ${long}`, '  -y, --yes            Short.']);
  });

  it('has no Flags section for a command without flags', () => {
    const lines = commandHelp(off, spec('inbox'));
    expect(lines.slice(0, 3)).toEqual(['Show what needs you', '', '  clara inbox']);
    expect(lines).not.toContain('Flags');
    expect(section(lines, 'Examples')).toEqual(['  clara inbox']);
  });

  it('shows the help of a subcommand', () => {
    const lines = commandHelp(off, spec('sprint close'));
    expect(lines.slice(0, 3)).toEqual([
      'Close the active sprint',
      '',
      '  clara sprint close [id] [flags]',
    ]);
    expect(section(lines, 'Examples')).toEqual([
      '  clara sprint close',
      '  clara sprint close --into S4',
    ]);
  });

  it('describes a command, from the command table or its operation', () => {
    const add = commandHelp(off, spec('add'));
    expect(add[3]).toBe('');
    expect(add[4]).toMatch(/^Adds a ticket with the next free id\./);
    const board = commandHelp(off, spec('board'));
    expect(board[4]).toMatch(/^Prints one column per status/);
  });

  it('lists exactly the flags the command takes, each of which the parser accepts', () => {
    for (const command of COMMANDS) {
      const lines = commandHelp(off, command);
      const rows = section(lines, 'Flags');
      const flags = listedFlags(command);
      expect(rows.map((row) => FLAG_ROW.exec(row)?.[2])).toEqual(flags.map((flag) => flag.name));
      flags.forEach((flag, index) => {
        const match = FLAG_ROW.exec(rows[index] ?? '');
        expect(match?.[1]).toBe(flag.short);
        // Neither the name nor what it does is cut, however long the description.
        expect(match?.[4] ?? '').toContain(flag.description ?? '');
        expect(match?.[3] === '').toBe(flag.kind === 'switch');
        if (flag.required) expect(match?.[4]).toMatch(/Required\.$/);
        const all = commandFlags(command);
        const parsed = tokenize([`--${flag.name}`, ...sample(flag)], all, command.name);
        expect(Object.keys(parsed.values)).toEqual([flag.key]);
        if (flag.short !== undefined) {
          const short = tokenize([`-${flag.short}`, ...sample(flag)], all, command.name);
          expect(Object.keys(short.values)).toEqual([flag.key]);
        }
      });
    }
  });

  it('gives every command a one-line summary and ends every help the same way', () => {
    for (const command of COMMANDS) {
      const lines = commandHelp(off, command);
      expect(lines[0]).toBe(summaryOf(command));
      expect(summaryOf(command)).toMatch(/^\S[^\n]*$/);
      expect(lines[2]).toBe(`  ${synopsis(command)}`);
      expect(lines.at(-1)).toBe(LAST_LINE);
    }
  });
});

describe('help with colour', () => {
  const every = (p: typeof on): string[][] => [
    mainHelp(p),
    ...PARENTS.map((parent) => groupHelp(p, parent)),
    ...COMMANDS.map((command) => commandHelp(p, command)),
  ];

  it('has no escape codes with colour off', () => {
    for (const lines of every(off)) {
      for (const line of lines) expect(line).not.toContain(ESC);
    }
  });

  it('reads the same with colour on once the codes are removed, so columns still line up', () => {
    const coloured = every(on);
    const bare = every(off);
    expect(coloured.map((lines) => lines.map(plain))).toEqual(bare);
    expect(coloured.flat().some((line) => line.includes(ESC))).toBe(true);
  });

  it('makes headings bold and the closing reminder dim', () => {
    expect(mainHelp(on)[0]).toBe(`${ESC}[1mclara${ESC}[22m ${VERSION}`);
    expect(mainHelp(on)).toContain(`${ESC}[1mGlobal flags${ESC}[22m`);
    const add = commandHelp(on, spec('add'));
    expect(add[0]).toBe(`${ESC}[1mCreate a ticket${ESC}[22m`);
    expect(add).toContain(`${ESC}[1mFlags${ESC}[22m`);
    expect(add.at(-1)).toBe(`${ESC}[2m${LAST_LINE}${ESC}[22m`);
  });
});
