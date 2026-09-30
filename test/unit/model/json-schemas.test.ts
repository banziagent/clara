/**
 * The JSON Schemas the package publishes (`clara/schemas/*.schema.json`) hold for the files
 * Clara writes: the golden files, every file and event of a whole lifecycle, and any ticket
 * the serialiser can produce. They are checked with a real JSON Schema validator in strict
 * mode, so a schema an editor would choke on fails here first.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { splitDocument } from '../../../library/format/frontmatter.js';
import { serializeTicket } from '../../../library/format/ticket.js';
import { parseYamlMap } from '../../../library/format/yaml.js';
import { jsonSchemas } from '../../../library/model/schemas.js';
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
import { ticket as anyTicket } from '../../helpers/arbitraries.js';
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
