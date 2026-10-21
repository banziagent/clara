/**
 * `docs/REST.md` is built from what the server is built from. These tests hold it to the
 * server: every operation the REST door offers and none it does not, every field each takes,
 * every refusal the server makes, and every route it answers.
 */
import { describe, expect, it } from 'vitest';
import { OPERATIONS, operationsFor } from '../../../library/ops/registry.js';
import { inputJsonSchema } from '../../../library/ops/schema.js';
import { REFUSALS } from '../../../server/http.js';
import { restReference } from '../../../server/reference.js';
import { testBoard } from '../../helpers/board.js';
import { testServer } from '../../helpers/server.js';

const doc = restReference();
const lines = doc.split('\n');

function section(heading: string): string {
  const start = lines.indexOf(heading);
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.startsWith('#'));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

describe('the REST reference', () => {
  it('is the same text every time, ending in one line feed with no trailing spaces', () => {
    expect(restReference()).toBe(doc);
    expect(doc.endsWith('\n')).toBe(true);
    expect(doc.endsWith('\n\n')).toBe(false);
    expect(lines.filter((line) => / +$/.test(line))).toEqual([]);
  });

  it('has a section for every operation the REST door offers, and for no other', () => {
    const described = lines.filter((line) => line.startsWith('### ')).map((line) => line.slice(4));
    expect(described).toEqual(operationsFor('rest').map((operation) => operation.name));
    for (const operation of OPERATIONS.filter((op) => !op.doors.includes('rest'))) {
      expect(doc, operation.name).not.toContain(`/api/ops/${operation.name}\``);
    }
  });

  it('lists every field each operation takes', () => {
    for (const operation of operationsFor('rest')) {
      const text = section(`### ${operation.name}`);
      const fields = Object.keys(
        (inputJsonSchema(operation) as { properties?: object }).properties ?? {},
      );
      for (const field of fields) expect(text, operation.name).toContain(`| \`${field}\` |`);
      if (fields.length === 0) expect(text).toContain('empty object');
    }
  });

  it('lists every refusal the server makes, with its status', () => {
    const refusals = section('## Refusals');
    for (const [code, { status }] of Object.entries(REFUSALS)) {
      expect(refusals).toContain(`| \`${code}\` | ${status} |`);
    }
  });

  it('describes only routes the server answers', async () => {
    const server = testServer(testBoard());
    for (const [method, path, body] of [
      ['GET', '/api/session', undefined],
      ['POST', '/api/ops/project.show', '{}'],
    ] as const) {
      expect(doc).toContain(`\`${method} ${path.replace('project.show', '<name>')}\``);
      const response = await server.request(path, {
        method,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.status, path).toBe(200);
    }
    const events = await server.request('/api/events');
    expect(events.headers.get('content-type')).toContain('text/event-stream');
    await events.body?.cancel();
    server.live.close();
    expect(doc).toContain('`GET /api/events`');
    const key = await server.request('/api/key', {
      method: 'POST',
      body: JSON.stringify({ once: server.once.mint() }),
    });
    expect(key.status).toBe(200);
    expect(doc).toContain('`POST /api/key`');
  });
});
