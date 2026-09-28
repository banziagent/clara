/**
 * The field table of `docs/QUERY.md`, written from `QUERY_FIELDS`. The doc test compares the
 * table in the doc with this one, so a field cannot change without its reference changing.
 */
import {
  QUERY_FIELDS,
  type QueryFieldInfo,
  type QueryFieldKind,
} from '../../../library/query/index.js';

const code = (text: string): string => `\`${text}\``;

/** What a field of each kind takes besides its fixed words. Empty means the words are all. */
const TAKES: Record<QueryFieldKind, string> = {
  enum: '',
  flag: '',
  presence: '',
  sort: '',
  person: 'a name',
  list: 'a name',
  name: 'a name',
  ticket: 'a ticket number or id',
  sprint: 'a sprint number or id',
  number: 'a number',
  text: 'text',
  date: 'a date, a date and time, a duration',
  limit: 'a whole number above zero',
};

/** One row of the table: the field and its aliases, operators, values, meaning and example. */
export function fieldRow(info: QueryFieldInfo): string {
  const cells = [
    [info.name, ...info.aliases].map(code).join(', '),
    info.operators.map(code).join(' '),
    [TAKES[info.kind], ...info.values.map(code)].filter(Boolean).join(', '),
    info.description,
    code(info.example),
  ];
  return `| ${cells.join(' | ')} |`;
}

/** The whole table, header first, as the lines the doc must hold. */
export function fieldTable(): string {
  return [
    '| Field | Operators | Takes | Meaning | Example |',
    '| --- | --- | --- | --- | --- |',
    ...QUERY_FIELDS.map(fieldRow),
  ].join('\n');
}
