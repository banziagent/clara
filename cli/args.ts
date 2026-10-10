/**
 * Turning a command line into an operation's input. The flags of a command are the fields
 * of its operation's input schema, so the command line cannot drift from the registry:
 * `depends_on` is `--depends-on`, a list takes commas or repeats, a field that can be
 * cleared takes `none`, and a true-or-false field is a switch with a `--no-` form. A list of
 * sentences, such as acceptance criteria, takes one item a flag and never splits at commas.
 *
 * The tokenizer is Clara's own (D-006): it knows each flag's type, so `--points -1` reads
 * -1 as the value, and an unknown flag gets a "did you mean" instead of a generic error.
 */
import { closest, fail } from '../library/errors.js';

/** The JSON Schema of one input field, as much of it as the command line needs. */
export interface FieldSchema {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: FieldSchema[];
  items?: FieldSchema;
  default?: unknown;
  description?: string;
}

export interface InputSchema {
  properties?: Record<string, FieldSchema>;
  required?: string[];
}

export type FlagKind = 'text' | 'number' | 'integer' | 'switch' | 'list' | 'json';

export interface Flag {
  /** The input field: `depends_on`. */
  key: string;
  /** The flag as typed, without dashes: `depends-on`. */
  name: string;
  kind: FlagKind;
  /** The field can be cleared with `none`. */
  nullable: boolean;
  choices?: string[];
  required: boolean;
  short?: string;
  /** What a list holds, when it is not text: `--done 1,2` is a list of whole numbers. */
  item?: 'number' | 'integer';
  /** A list of sentences: each time the flag is given is one item, commas and all. */
  whole?: boolean;
  description?: string;
}

/** The kind of a field, looking through `anyOf` and nullable type lists. */
type Kinded = Pick<Flag, 'kind' | 'nullable' | 'choices' | 'item'>;

function kindOf(field: FieldSchema): Kinded {
  const options = field.anyOf ?? [field];
  let nullable = false;
  let kind: FlagKind | undefined;
  let choices: string[] | undefined;
  let item: Flag['item'];
  for (const option of options) {
    const items = option.items?.type;
    if (items === 'integer' || items === 'number') item = items;
    const types = Array.isArray(option.type) ? option.type : [option.type];
    for (const type of types) {
      if (type === 'null') nullable = true;
      else if (type === 'string') kind ??= 'text';
      else if (type === 'number') kind ??= 'number';
      else if (type === 'integer') kind ??= 'integer';
      else if (type === 'boolean') kind ??= 'switch';
      else if (type === 'array') kind ??= 'list';
    }
    if (option.enum) choices = option.enum.filter((v): v is string => typeof v === 'string');
  }
  const result: Kinded = { kind: kind ?? 'json', nullable };
  if (choices !== undefined && choices.length > 0) result.choices = choices;
  if (result.kind === 'list' && item !== undefined) result.item = item;
  return result;
}

export const flagName = (key: string): string => key.replaceAll('_', '-');

/**
 * Lists whose items are sentences. A comma belongs to the sentence, so these are never split
 * at commas; the flag is repeated for each item instead.
 */
const SENTENCE_LISTS: ReadonlySet<string> = new Set(['criteria']);

/** The flags of an input schema, in the order the schema lists its fields. */
export function flagsOf(schema: InputSchema, shorts: Record<string, string> = {}): Flag[] {
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {}).map(([key, field]) => {
    const flag: Flag = { key, name: flagName(key), ...kindOf(field), required: required.has(key) };
    if (flag.kind === 'list' && SENTENCE_LISTS.has(key)) flag.whole = true;
    const short = shorts[key];
    if (short !== undefined) flag.short = short;
    if (field.description !== undefined) flag.description = field.description;
    return flag;
  });
}

const usage = (message: string, hint: string) => fail('INVALID_INPUT', message, hint);

/**
 * A number as people write one: digits, maybe a minus and a decimal part. JavaScript's own
 * `Number()` also reads `0x10`, `0b11`, `1e1` and `+5`, which nobody means as story points.
 */
const DECIMAL = /^-?[0-9]+(?:\.[0-9]+)?$/;

/** Converts one value typed on the command line to what the field holds. */
export function convert(flag: Flag, raw: string, label = `--${flag.name}`): unknown {
  if (flag.nullable && raw === 'none') return null;
  switch (flag.kind) {
    case 'number':
    case 'integer': {
      // Spaces around the digits are dropped, as they are around the items of a list.
      const text = raw.trim();
      const fits = (value: number) =>
        Number.isFinite(value) && (flag.kind !== 'integer' || Number.isInteger(value));
      const value = DECIMAL.test(text) ? Number(text) : Number.NaN;
      if (!fits(value)) {
        // `0x10` or `1e1` is a number to JavaScript; say which one, written plainly.
        const meant = text === '' ? Number.NaN : Number(text);
        throw usage(
          `${label} takes ${flag.kind === 'integer' ? 'a whole number' : 'a number'}, not "${raw}".`,
          fits(meant)
            ? `Write it in plain digits, as ${meant}${flag.nullable ? ', or none to clear it' : ''}.`
            : flag.nullable
              ? 'Write a number, or none to clear it.'
              : 'Write a number, such as 3.',
        );
      }
      // `-0` is zero.
      return value === 0 ? 0 : value;
    }
    case 'switch':
      if (/^(true|yes|1)$/i.test(raw)) return true;
      if (/^(false|no|0)$/i.test(raw)) return false;
      throw usage(
        `${label} is true or false, not "${raw}".`,
        `Write ${label} or --no-${flag.name}.`,
      );
    case 'list': {
      if (flag.whole) return raw.trim() === '' ? [] : [raw.trim()];
      const items = raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');
      const kind = flag.item;
      if (kind === undefined) return items;
      const each: Flag = { ...flag, kind, nullable: false };
      return items.map((item) => convert(each, item, label));
    }
    case 'json':
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    default:
      if (flag.choices && !flag.choices.includes(raw)) {
        const near = closest(raw, flag.choices);
        throw usage(
          `${label} cannot be "${raw}".`,
          near !== undefined
            ? `Did you mean ${near}? It takes one of: ${flag.choices.join(', ')}.`
            : `It takes one of: ${flag.choices.join(', ')}.`,
        );
      }
      return raw;
  }
}

export interface Positional {
  key: string;
  /** Takes every remaining word, joined by spaces: titles, comments, queries. */
  rest?: boolean;
  optional?: boolean;
}

export interface Parsed {
  /** Values by input key. */
  values: Record<string, unknown>;
  positionals: string[];
}

/** A global flag taken out of the words before the command read them, by its place. */
export interface TakenFlag {
  word: string;
  /** The index of the word it stood before, among the words left once globals are out. */
  at: number;
}

/**
 * A word that leaves tickets out of a query (docs/QUERY.md): a field and its operator, as in
 * `-status:done`, `-Label=auth`, `-created<7d` or `-status!=done` (which the query refuses
 * with its own hint), or a group or quoted phrase, as in `-(type:bug or type:chore)`. The
 * field name follows the query lexer: a letter or underscore, then letters, digits and
 * underscores. A bare `-flaky` is not one, since it reads as the short flag -f.
 */
const LEFT_OUT_TERM = /^-(?:[A-Za-z_][A-Za-z0-9_]*(?:[:=<>]|!=)|[("])/u;

export interface TokenizeOptions {
  /**
   * The command takes a query, so a word shaped like a left-out term is part of it, unless
   * its letter is one of the command's short flags: flags always come first.
   */
  query?: boolean;
  /**
   * Positionals from `from` on are free text, `<key...>`: a flag with words of it on both
   * sides is refused, since it could as well be a word of the text.
   */
  text?: { key: string; from: number };
  /** Global flags taken out of these words already, so their places can still be checked. */
  taken?: readonly TakenFlag[];
}

/** The longest example command a hint spells out; past it, the hint describes the change. */
const LONGEST_EXAMPLE = 100;

/**
 * How to keep the word at `at` as text: `--` before it, shown on the words as they were typed
 * so the example can be run as it stands. Every word after `--` is text, so the words after
 * it, which were text already or would have been refused inside it, stay as they were.
 */
function textTip(command: string, words: readonly string[], at: number): string {
  const example = [
    'clara',
    command,
    ...words.slice(0, at).map(shellWord),
    '--',
    ...words.slice(at).map(shellWord),
  ].join(' ');
  return example.length <= LONGEST_EXAMPLE
    ? `put -- before it, since every word after -- is text: \`${example}\`.`
    : 'put -- before it, since every word after -- is text.';
}

/**
 * A word as it would be typed in a shell: bare when it is safe bare, in double quotes when
 * nothing in it means something there, and in single quotes otherwise.
 */
export function shellWord(word: string): string {
  if (/^[\w@%+=:,./-]+$/.test(word)) return word;
  if (!/["$`\\!]/.test(word)) return `"${word}"`;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * A flag with words of a text on both sides of it, as in `clara comment 1 Run it with -q to
 * see`: the person may have meant the flag or the word, and taking the flag drops a word from
 * the text, or acts as someone else or on another board. Before or after the text, a flag is a
 * flag.
 */
function refuseFlagsInText(
  places: readonly { word: string; before: number }[],
  count: number,
  text: { key: string; from: number },
): void {
  const inside = places.find((place) => place.before > text.from && place.before < count);
  if (inside === undefined) return;
  throw usage(
    `${inside.word} is inside the words of <${flagName(text.key)}>, so it could be a flag or part of the text.`,
    `Quote the text to keep ${inside.word} in it, or put ${inside.word} after the text.`,
  );
}

/**
 * Splits the words after the command into flag values and positionals. Flags may come
 * anywhere; `--` makes everything after it a positional.
 */
export function tokenize(
  words: readonly string[],
  flags: readonly Flag[],
  command: string,
  options: TokenizeOptions = {},
): Parsed {
  const byName = new Map(flags.map((flag) => [flag.name, flag]));
  const byShort = new Map(
    flags.filter((flag) => flag.short !== undefined).map((flag) => [flag.short, flag]),
  );
  const values: Record<string, unknown> = {};
  const positionals: string[] = [];
  /** Each flag as it was typed, with how many positionals came before it. */
  const places: { word: string; before: number }[] = [];
  const takenAt = (i: number) => {
    for (const taken of options.taken ?? []) {
      if (taken.at === i) places.push({ word: taken.word, before: positionals.length });
    }
  };
  const set = (flag: Flag, value: unknown) => {
    if (flag.kind === 'list' && Array.isArray(value) && Array.isArray(values[flag.key])) {
      values[flag.key] = [...(values[flag.key] as unknown[]), ...value];
    } else {
      values[flag.key] = value;
    }
  };

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] as string;
    takenAt(i);
    if (word === '--') {
      positionals.push(...words.slice(i + 1));
      break;
    }
    if (
      !word.startsWith('-') ||
      word === '-' ||
      /^-\d/.test(word) ||
      (options.query === true && LEFT_OUT_TERM.test(word) && !byShort.has(word.charAt(1)))
    ) {
      positionals.push(word);
      continue;
    }
    const long = word.startsWith('--');
    const eq = word.indexOf('=');
    const name = long ? word.slice(2, eq === -1 ? undefined : eq) : word.slice(1, 2);
    // `--title=a=b` splits at the first "=". A short flag's value is everything after the
    // letter, less one "=" written straight after it: `-ta=b` and `-t=a=b` are both "a=b".
    const inline = long
      ? eq === -1
        ? undefined
        : word.slice(eq + 1)
      : word.length === 2
        ? undefined
        : word.slice(word[2] === '=' ? 3 : 2);
    let flag = long ? byName.get(name) : byShort.get(name);
    let negated = false;
    if (flag === undefined && long && name.startsWith('no-')) {
      const positive = byName.get(name.slice(3));
      if (positive?.kind === 'switch') {
        flag = positive;
        negated = true;
      }
    }
    if (flag === undefined) {
      // A word with a space before any "=" names no flag: it is text that starts with a dash.
      const spaced = /\s/.test(word.split('=')[0] as string);
      const near = spaced ? undefined : closest(name, [...byName.keys()]);
      const asText =
        options.text !== undefined && positionals.length >= options.text.from
          ? textTip(command, words, i)
          : undefined;
      throw usage(
        spaced
          ? `${shellWord(word)} starts with a dash, so it reads as a flag, and \`clara ${command}\` has no such flag.`
          : `Unknown flag ${long ? '--' : '-'}${name} for \`clara ${command}\`.`,
        !long && options.query === true
          ? `To leave out tickets with a word, put the query after --, as in \`clara ${command} -- ${word}\`. See \`clara ${command} --help\` for its flags.`
          : near !== undefined
            ? `Did you mean --${near}? ${asText === undefined ? `See \`clara ${command} --help\`.` : `Or, if ${word} is text, ${asText}`}`
            : asText === undefined
              ? `See \`clara ${command} --help\` for its flags.`
              : `If it is text, ${asText}`,
      );
    }
    places.push({ word, before: positionals.length });
    const label = `--${flag.name}`;
    if (flag.kind === 'switch') {
      if (negated) {
        if (inline !== undefined)
          throw usage(`--no-${flag.name} takes no value.`, `Write --no-${flag.name} on its own.`);
        set(flag, false);
      } else {
        set(flag, inline === undefined ? true : convert(flag, inline, label));
      }
      continue;
    }
    let raw = inline;
    if (raw === undefined) {
      const next = words[i + 1];
      if (next === undefined || next === '--' || (next.startsWith('--') && next.length > 2)) {
        throw usage(
          `${label} needs a value.`,
          flag.choices ? `It takes one of: ${flag.choices.join(', ')}.` : `Write ${label} <value>.`,
        );
      }
      raw = next;
      i += 1;
    }
    set(flag, convert(flag, raw, label));
  }
  if (options.text !== undefined) refuseFlagsInText(places, positionals.length, options.text);
  return { values, positionals };
}

/**
 * Places positionals into the input by the command's argument list. A field given both as a
 * positional and as a flag is a usage error, so nothing is silently dropped.
 */
export function placePositionals(
  parsed: Parsed,
  args: readonly Positional[],
  flags: readonly Flag[],
  command: string,
  synopsis: string,
): Record<string, unknown> {
  const values = { ...parsed.values };
  const words = [...parsed.positionals];
  for (const arg of args) {
    if (words.length === 0) break;
    const taken = arg.rest ? words.splice(0).join(' ') : (words.shift() as string);
    if (values[arg.key] !== undefined) {
      throw usage(
        `<${flagName(arg.key)}> was given twice: as "${taken}" and as --${flagName(arg.key)}.`,
        `Give it once. Usage: ${synopsis}`,
      );
    }
    const flag = flags.find((candidate) => candidate.key === arg.key);
    values[arg.key] = flag ? convert(flag, taken, `<${flagName(arg.key)}>`) : taken;
  }
  if (words.length > 0) {
    throw usage(
      `\`clara ${command}\` does not take "${words.join(' ')}".`,
      `Usage: ${synopsis}. Quote text that has spaces in it.`,
    );
  }
  for (const arg of args) {
    if (!arg.optional && values[arg.key] === undefined) {
      throw usage(`\`clara ${command}\` needs <${flagName(arg.key)}>.`, `Usage: ${synopsis}`);
    }
  }
  // Checked here, before anything runs, so the error names the flag as it is typed rather than
  // the field the operation would have found missing.
  for (const flag of flags) {
    if (flag.required && values[flag.key] === undefined) {
      throw usage(`\`clara ${command}\` needs --${flag.name}.`, `Usage: ${synopsis}`);
    }
  }
  return values;
}
