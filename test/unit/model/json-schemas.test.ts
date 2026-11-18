/**
 * The JSON Schemas the package publishes (`clara-ipm/schemas/*.schema.json`) hold for the files
 * Clara writes: the golden files, every file and event of a whole lifecycle, and any ticket
 * the serialiser can produce. And the other way round: every file a schema accepts, Clara
 * reads, field by field and file by file, except the few things the schemas' description
 * says Clara forgives. They are checked with a real JSON Schema validator in strict mode, so
 * a schema an editor would choke on fails here first.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { stringify as writeYaml } from 'yaml';
import type { ZodType } from 'zod';
import { isClaraError } from '../../../library/errors.js';
import { parseConfig } from '../../../library/format/config.js';
import { splitDocument } from '../../../library/format/frontmatter.js';
import { parseAgent, parseRelease, parseSprint } from '../../../library/format/records.js';
import { parseTicket, serializeTicket } from '../../../library/format/ticket.js';
import { parseYamlMap } from '../../../library/format/yaml.js';
import {
  AGENT_KEYS,
  actorSchema,
  agentFrontSchema,
  agentNameSchema,
  assigneeSchema,
  branchSchema,
  dateSchema,
  jsonSchemas,
  labelSchema,
  noteSchema,
  personNameSchema,
  pullRequestSchema,
  RELEASE_KEYS,
  SPRINT_KEYS,
  slugSchema,
  TICKET_KEYS,
  timestampSchema,
  titleSchema,
} from '../../../library/model/schemas.js';
import { viewSave } from '../../../library/ops/project.js';
import {
  releaseCreate,
  releaseShip,
  sprintClose,
  sprintCreate,
  sprintStart,
} from '../../../library/ops/sprints.js';
import { ticketArchive, ticketLink, ticketUpdate } from '../../../library/ops/tickets.js';
import {
  ticketAnswer,
  ticketBlock,
  ticketCheckpoint,
  ticketClaim,
  ticketComment,
  ticketComplete,
} from '../../../library/ops/workflow.js';
import {
  ticket as anyTicket,
  edgyText,
  nearLength,
  roughTimestamp,
  yamlValue,
} from '../../helpers/arbitraries.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';
import { fixture } from '../../helpers/fixtures.js';
import { fc } from '../../helpers/property.js';

type Name = keyof ReturnType<typeof jsonSchemas>;

const schemas = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const validators = Object.fromEntries(
  Object.entries(schemas).map(([name, schema]) => [name, ajv.compile(schema)]),
) as Record<Name, ReturnType<typeof ajv.compile>>;

/** The validator's complaints, as `path message` lines; empty when the value passes. */
function problems(name: Name, value: unknown): string[] {
  const validate = validators[name];
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message}`);
}

function frontMatter(text: string): Record<string, unknown> {
  const document = splitDocument(text);
  if (!document) throw new Error('no front matter');
  return parseYamlMap(document.yaml);
}

/** Which schema describes a file in `.clara`, by where it lives. */
function schemaFor(path: string): Name | undefined {
  if (path === 'config.json') return 'config';
  if (/^(tickets|archive)\/.+\.md$/.test(path)) return 'ticket';
  if (/^sprints\/.+\.md$/.test(path)) return 'sprint';
  if (/^releases\/.+\.md$/.test(path)) return 'release';
  if (/^agents\/.+\.md$/.test(path)) return 'agent';
  if (/^views\/.+\.json$/.test(path)) return 'view';
  if (/^activity\/.+\.jsonl$/.test(path)) return 'event';
  return undefined;
}

describe('published JSON Schemas', () => {
  it('are draft 2020-12 schemas with a title and a description', () => {
    for (const schema of Object.values(schemas)) {
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema.title).toMatch(/^Clara /);
      expect(schema.description).toMatch(/\.clara\//);
    }
  });

  it('accept the golden files', () => {
    expect(problems('config', JSON.parse(fixture('format/config.json')))).toEqual([]);
    expect(problems('view', JSON.parse(fixture('format/view.json')))).toEqual([]);
    for (const file of ['ticket-full.md', 'ticket-minimal.md', 'ticket-spec.md']) {
      expect(problems('ticket', frontMatter(fixture(`format/${file}`)))).toEqual([]);
    }
    expect(problems('sprint', frontMatter(fixture('format/sprint.md')))).toEqual([]);
    expect(problems('release', frontMatter(fixture('format/release.md')))).toEqual([]);
    expect(problems('agent', frontMatter(fixture('format/agent.md')))).toEqual([]);
  });

  it('accept every file and event a whole lifecycle writes', async () => {
    const board = testBoard();
    const shipped = await board.create('Send sign-in links by email', { points: 3 });
    const waiting = await board.create('Expire links after a while', { labels: ['auth'] });
    await board.run(ticketLink, PERSON, { id: waiting, kind: 'depends_on', target: shipped });
    await board.run(sprintCreate, PERSON, { name: 'Sign-in week', goal: 'People can sign in.' });
    await board.run(ticketUpdate, PERSON, { id: shipped, sprint: 'S1' });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    await board.run(ticketClaim, AGENT, { id: shipped });
    await board.run(ticketCheckpoint, AGENT, { id: shipped, handoff: 'Links send; expiry next.' });
    await board.run(ticketBlock, AGENT, {
      id: shipped,
      reason: 'The expiry is not decided.',
      question: 'How long should a link live?',
    });
    await board.run(ticketAnswer, PERSON, { id: shipped, answer: '15 minutes.' });
    await board.run(ticketComment, PERSON, { id: shipped, text: 'Use the existing mailer.' });
    await board.run(ticketComplete, AGENT, {
      id: shipped,
      summary: 'Links expire after 15 minutes.',
    });
    await board.run(releaseCreate, PERSON, { id: 'v0.3.0', name: 'Sign-in', date: '2026-12-01' });
    await board.run(releaseShip, PERSON, { id: 'v0.3.0' });
    await board.run(sprintClose, PERSON, {});
    await board.run(viewSave, PERSON, { name: 'auth', query: 'label:auth' });
    await board.run(ticketArchive, PERSON, { id: shipped });

    const files = board.storage.snapshot();
    const seen = new Set<Name>();
    for (const [path, text] of Object.entries(files)) {
      const name = schemaFor(path);
      if (name === undefined) continue;
      seen.add(name);
      const values =
        name === 'event'
          ? text
              .split('\n')
              .filter(Boolean)
              .map((line) => JSON.parse(line))
          : name === 'config' || name === 'view'
            ? [JSON.parse(text)]
            : [frontMatter(text)];
      for (const value of values)
        expect({ path, problems: problems(name, value) }).toEqual({ path, problems: [] });
    }
    // The lifecycle reached every kind of file but agent profiles, which only people write.
    expect([...seen].sort()).toEqual(['config', 'event', 'release', 'sprint', 'ticket', 'view']);
    const kinds = new Set((await board.events()).map((event) => event.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(12);
  });

  it('accept any ticket the serialiser writes', () => {
    fc.assert(
      fc.property(anyTicket, (ticket) => {
        expect(problems('ticket', frontMatter(serializeTicket(ticket)))).toEqual([]);
      }),
    );
  });

  it('refuse what Clara refuses', () => {
    const ticket = frontMatter(fixture('format/ticket-minimal.md'));
    expect(problems('ticket', { ...ticket, status: 'doing' })).not.toEqual([]);
    expect(problems('ticket', { ...ticket, priority: 'urgent' })).not.toEqual([]);
    expect(problems('ticket', { ...ticket, points: -1 })).not.toEqual([]);
    const { key: _key, ...keyless } = JSON.parse(fixture('format/config.json'));
    expect(problems('config', keyless)).not.toEqual([]);
    expect(problems('event', { id: 'not-an-event' })).not.toEqual([]);
  });
});

/** The published schema of one field, found by its path in a file's schema, compiled alone. */
function fieldValidator(name: Name, path: readonly string[]) {
  let node: unknown = schemas[name];
  for (const step of path) node = (node as Record<string, unknown>)[step];
  return ajv.compile(node as Record<string, unknown>);
}

/**
 * Fields whose rule Clara checks and the schema states. Each is fed text on the edges of its
 * rule: device names, `..`, separators, letters outside ASCII, and lengths either side of
 * the limit counted in characters that take two UTF-16 units.
 */
const FIELDS: {
  what: string;
  zod: ZodType;
  schema: [Name, ...string[]];
  text: fc.Arbitrary<string>;
}[] = [
  {
    what: 'a title',
    zod: titleSchema,
    schema: ['ticket', 'properties', 'title'],
    text: fc.oneof(edgyText, nearLength(200)),
  },
  {
    what: 'an assignee',
    zod: assigneeSchema,
    schema: ['ticket', 'properties', 'assignee'],
    text: edgyText,
  },
  { what: 'an actor', zod: actorSchema, schema: ['event', 'properties', 'actor'], text: edgyText },
  {
    what: "a person's name",
    zod: personNameSchema,
    schema: ['config', 'properties', 'people', 'items'],
    text: fc.oneof(edgyText, nearLength(40)),
  },
  {
    what: 'an agent name',
    zod: agentNameSchema,
    schema: ['agent', 'properties', 'name'],
    text: fc.oneof(
      edgyText,
      nearLength(40).map((name) => name.replace(/[^a]/gu, 'b')),
    ),
  },
  {
    what: 'a release',
    zod: slugSchema,
    schema: ['ticket', 'properties', 'release'],
    text: fc.oneof(edgyText, nearLength(64)),
  },
  {
    what: 'a label',
    zod: labelSchema,
    schema: ['ticket', 'properties', 'labels', 'items'],
    text: fc.oneof(edgyText, nearLength(49)),
  },
  {
    what: 'a branch',
    zod: branchSchema,
    schema: ['ticket', 'properties', 'branch'],
    text: fc.oneof(edgyText, nearLength(200)),
  },
  {
    what: 'a pull request',
    zod: pullRequestSchema,
    schema: ['ticket', 'properties', 'pr'],
    text: fc.oneof(
      edgyText,
      fc.constantFrom('42', '0', '007', '1234567890'),
      nearLength(292).map((rest) => `https://${rest}`),
    ),
  },
  {
    what: 'a due date',
    zod: dateSchema,
    schema: ['ticket', 'properties', 'due'],
    text: fc.oneof(
      edgyText,
      roughTimestamp.map((time) => time.slice(0, 10)),
    ),
  },
  {
    what: 'a note',
    zod: noteSchema,
    schema: ['ticket', 'properties', 'blocked_reason'],
    text: nearLength(4000),
  },
  {
    what: "an agent's model",
    zod: agentFrontSchema.shape.model,
    schema: ['agent', 'properties', 'model'],
    text: fc.oneof(edgyText, nearLength(100)),
  },
];

describe('what the published JSON Schemas accept, Clara reads', () => {
  for (const field of FIELDS) {
    it(`agrees with Clara on ${field.what}, character for character`, () => {
      const [name, ...path] = field.schema;
      const validate = fieldValidator(name, path);
      const seen = { accepted: 0, refused: 0 };
      fc.assert(
        fc.property(field.text, (text) => {
          const clara = field.zod.safeParse(text).success;
          seen[clara ? 'accepted' : 'refused']++;
          expect({ text, schema: validate(text) }).toEqual({ text, schema: clara });
        }),
      );
      // Both sides of the rule were reached, so the agreement means something.
      expect(seen.accepted).toBeGreaterThan(0);
      expect(seen.refused).toBeGreaterThan(0);
    });
  }

  it('agrees with Clara on times, except the offsets its description names', () => {
    const validate = fieldValidator('ticket', ['properties', 'created']);
    const seen = { both: 0, neither: 0, corner: 0 };
    /** A time on the first day of year 0 ahead of UTC, or on the last of 9999 behind it. */
    const corner = (text: string) =>
      /^0000-01-01T.*\+(?!00:00$)/u.test(text) || /^9999-12-31T.*-(?!00:00$)/u.test(text);
    fc.assert(
      fc.property(fc.oneof(roughTimestamp, edgyText), (text) => {
        const clara = timestampSchema.safeParse(text).success;
        const schema = validate(text);
        if (schema) expect({ text, clara }).toEqual({ text, clara: true });
        if (clara && !schema)
          expect({ text, corner: corner(text) }).toEqual({ text, corner: true });
        seen[clara && schema ? 'both' : !clara && !schema ? 'neither' : 'corner']++;
      }),
    );
    expect(seen.both).toBeGreaterThan(0);
    expect(seen.neither).toBeGreaterThan(0);
    expect(validate('0000-01-01T00:30:00+00:30')).toBe(false);
    expect(timestampSchema.safeParse('0000-01-01T00:30:00+00:30').success).toBe(true);
    expect(validate('9999-12-31T23:00:00-00:00')).toBe(true);
    expect(validate('9999-12-31T23:00:00Z')).toBe(true);
  });

  /** An object with exactly these own keys, `__proto__` among them if it comes up. */
  const own = (entries: readonly (readonly [string, unknown])[]) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of entries) {
      Object.defineProperty(out, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  };
  const PROTOTYPE = fc.constantFrom('__proto__', 'constructor', 'prototype');
  /** A value as a person or another tool might write it: often right, often near. */
  const fieldValue: fc.Arbitrary<unknown> = fc.oneof(
    fc.constantFrom('task', 'bug', 'p1', 'done', 'backlog', 'active', 'planned', 'shipped'),
    fc.constantFrom('GEN-12', 'S1', 'v0.3.0', '42', 'agent:claude', 'sherwin', 'claude', 'guarded'),
    fc.constantFrom('2026-12-01', '2026-11-16T18:02:11Z', 'https://example.com/pull/7', ''),
    roughTimestamp,
    roughTimestamp.map((time) => time.slice(0, 10)),
    edgyText,
    nearLength(200),
    fc.integer({ min: -2, max: 1002 }),
    fc.double({ noNaN: true }),
    fc.boolean(),
    fc.constant(null),
    fc.array(fc.oneof(edgyText, fc.constantFrom('GEN-3', 'auth')), { maxLength: 3 }),
    fc.record({ points: fc.integer({ min: -1, max: 5 }), tickets: fc.integer({ min: 0, max: 3 }) }),
    yamlValue,
    // A key that could reach a prototype, somewhere inside.
    fc.tuple(PROTOTYPE, yamlValue).map(([key, value]) => [
      own([
        ['x', 1],
        [key, value],
      ]),
    ]),
  );
  /** Some known fields of a file changed, and sometimes a field Clara does not know added. */
  const changes = (keys: readonly string[]) =>
    fc.array(
      fc.tuple(
        fc.oneof(fc.constantFrom(...keys), PROTOTYPE, fc.constantFrom('team', 'yes')),
        fieldValue,
      ),
      {
        minLength: 1,
        maxLength: 3,
      },
    );

  const FRONT_MATTER = [
    {
      name: 'ticket',
      keys: TICKET_KEYS,
      read: parseTicket,
      base: () => frontMatter(fixture('format/ticket-full.md')),
    },
    {
      name: 'sprint',
      keys: SPRINT_KEYS,
      read: parseSprint,
      base: () => frontMatter(fixture('format/sprint.md')),
    },
    {
      name: 'release',
      keys: RELEASE_KEYS,
      read: parseRelease,
      base: () => frontMatter(fixture('format/release.md')),
    },
    {
      name: 'agent',
      keys: AGENT_KEYS,
      read: parseAgent,
      base: () => frontMatter(fixture('format/agent.md')),
    },
  ] as const;

  for (const file of FRONT_MATTER) {
    it(`reads every ${file.name} file the schema accepts, as any YAML writer writes it`, () => {
      const seen = { accepted: 0, refused: 0 };
      fc.assert(
        fc.property(changes(file.keys), (edits) => {
          const front = own([...Object.entries(file.base()), ...edits]);
          if (!validators[file.name](front)) {
            seen.refused++;
            return;
          }
          seen.accepted++;
          const text = `---\n${writeYaml(front)}---\n`;
          expect({ text, read: attempt(() => file.read(text)) }).toEqual({ text, read: 'read' });
        }),
      );
      expect(seen.accepted).toBeGreaterThan(20);
      expect(seen.refused).toBeGreaterThan(20);
    });
  }

  it('reads every config.json the schema accepts', () => {
    const base = () => JSON.parse(fixture('format/config.json')) as Record<string, unknown>;
    const configValue = fc.oneof(
      fieldValue,
      fc.integer({ min: 0, max: 3 }),
      fc.array(fc.oneof(edgyText, fc.constantFrom('ada', 'agent')), { maxLength: 3 }),
      fc.record({ mode: fc.constantFrom('human', 'gates', 'agent', 'none') }),
      fc.array(
        fc.record({
          name: fc.oneof(edgyText, fc.constant('test')),
          run: fc.oneof(nearLength(2000), fc.constant('npm test')),
        }),
        { maxLength: 2 },
      ),
    );
    const keys = [
      'version',
      'key',
      'name',
      'people',
      'review',
      'checks',
      'stale_after_minutes',
      'wip_limits',
    ];
    const seen = { accepted: 0, refused: 0 };
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.oneof(fc.constantFrom(...keys), PROTOTYPE), configValue), {
          minLength: 1,
          maxLength: 3,
        }),
        (edits) => {
          const text = JSON.stringify(own([...Object.entries(base()), ...edits]), null, 2);
          if (!validators.config(JSON.parse(text))) {
            seen.refused++;
            return;
          }
          seen.accepted++;
          expect({ text, read: attempt(() => parseConfig(text)) }).toEqual({ text, read: 'read' });
        },
      ),
    );
    expect(seen.accepted).toBeGreaterThan(20);
    expect(seen.refused).toBeGreaterThan(20);
  });

  it('refuses what Clara forgives, as the schemas say, and nothing else', () => {
    const ticket = (lines: string) =>
      `---\nid: GEN-12\ntitle: Send sign-in links\ncreated: 2026-11-16T18:02:11Z\n${lines}\n---\n`;
    const schema = (text: string) => problems('ticket', frontMatter(text));

    // A pull request written as a bare number: Clara reads it as text.
    expect(schema(ticket('pr: 42'))).not.toEqual([]);
    expect(parseTicket(ticket('pr: 42')).pr).toBe('42');
    // An optional field left empty: Clara reads it as unset.
    expect(schema(ticket('epic:'))).not.toEqual([]);
    expect(parseTicket(ticket('epic:')).epic).toBeUndefined();
    // A time a moment after the start of year 0, written ahead of UTC: Clara reads it in UTC.
    const early = ticket('started: 0000-01-01T00:30:00+00:30');
    expect(schema(early)).not.toEqual([]);
    expect(parseTicket(early).started).toBe('0000-01-01T00:00:00Z');

    // A title of 404 is not forgiven: both refuse it, and Clara says what to do.
    const numbered = `---\nid: GEN-12\ntitle: 404\ncreated: 2026-11-16T18:02:11Z\n---\n`;
    expect(schema(numbered)).not.toEqual([]);
    const error = catchError(() => parseTicket(numbered));
    expect(isClaraError(error) && error.hint).toMatch(/a title of 404, needs quotes/);
    // Nor a key that could reach a prototype, however deep.
    const deep = ticket('team:\n  - x: 1\n    __proto__: {polluted: true}');
    expect(() => parseTicket(deep)).toThrow(/__proto__/);
    const parsed = JSON.parse(
      '{"id":"GEN-12","title":"t","created":"2026-11-16T18:02:11Z","team":[{"x":1,"__proto__":{}}]}',
    );
    expect(problems('ticket', parsed)).not.toEqual([]);
    expect(problems('ticket', { ...parsed, team: [{ x: 1 }] })).toEqual([]);
  });
});

/** 'read', or why it could not be. */
function attempt(read: () => unknown): string {
  try {
    read();
    return 'read';
  } catch (error) {
    return isClaraError(error) ? `${error.message} ${error.hint}` : String(error);
  }
}

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
}
