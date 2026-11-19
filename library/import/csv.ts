/**
 * A small CSV reader for the Jira and Linear exports (RFC 4180): fields split by commas,
 * records by CRLF or LF, a field in double quotes may hold commas, line breaks and quotes
 * written twice. Spreadsheet tools add a byte-order mark and Windows line endings, so both
 * are accepted. It is lenient where a strict reader would stop: a quote that is never closed
 * runs to the end of the text, and a stray quote inside an unquoted field is kept as a
 * character. An import reports rows it cannot use; it does not refuse a file over one quote.
 */

/** Every record of the text as a list of fields. Blank lines are left out. */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  // Inside a quoted field, where commas and line breaks are text and "" is one quote.
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  while (i < input.length) {
    const char = input[i] as string;
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\r' || char === '\n') {
      endRow();
      if (char === '\r' && input[i + 1] === '\n') i += 1;
    } else {
      field += char;
    }
    i += 1;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/**
 * A CSV file read as a header and records. Column names are matched without regard to case
 * or surrounding space, because Jira writes "Due Date" in one version and "Due date" in
 * another. A name may appear more than once: Jira writes one "Labels" column per label.
 */
export class CsvTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly #columns = new Map<string, number[]>();

  constructor(text: string) {
    const [header = [], ...rows] = parseCsv(text);
    this.header = header.map((name) => name.trim());
    this.rows = rows;
    this.header.forEach((name, index) => {
      const key = name.toLowerCase();
      this.#columns.set(key, [...(this.#columns.get(key) ?? []), index]);
    });
  }

  /** True when the header has a column of this name. */
  has(name: string): boolean {
    return this.#columns.has(name.toLowerCase());
  }

  /**
   * The first non-empty value in a row among the columns of these names, tried in order,
   * trimmed. Empty when none has one.
   */
  get(row: readonly string[], ...names: string[]): string {
    for (const name of names) {
      for (const value of this.all(row, name)) return value;
    }
    return '';
  }

  /** Every non-empty value in a row under columns of this name, trimmed, in column order. */
  all(row: readonly string[], name: string): string[] {
    const indexes = this.#columns.get(name.toLowerCase()) ?? [];
    return indexes.map((index) => (row[index] ?? '').trim()).filter((value) => value !== '');
  }

  /** The value as written, untrimmed, for text such as a description whose indents matter. */
  raw(row: readonly string[], name: string): string {
    const index = this.#columns.get(name.toLowerCase())?.[0];
    return index === undefined ? '' : (row[index] ?? '');
  }
}
