import { describe, expect, it } from 'vitest';
import { OPERATIONS } from '../../../library/ops/registry.js';
import { describeField, inputJsonSchema } from '../../../library/ops/schema.js';

describe('inputJsonSchema', () => {
  // The CLI help, the MCP tool list and docs/CLI.md all read these descriptions. A field
  // without one would show up as a bare flag that nobody can learn from.
  it.each(OPERATIONS.map((operation) => [operation.name, operation] as const))(
    'describes every input field of %s',
    (_, operation) => {
      const schema = inputJsonSchema(operation);
      expect(schema.type).toBe('object');
      expect(schema.$schema).toBeUndefined();
      for (const [field, property] of Object.entries(schema.properties ?? {})) {
        expect(property.description, `${operation.name}.${field}`).toEqual(expect.any(String));
        expect((property.description as string).length).toBeGreaterThan(5);
      }
    },
  );

  it('returns the same schema each time it is asked', () => {
    const operation = OPERATIONS[0];
    if (operation === undefined) throw new Error('no operations');
    expect(inputJsonSchema(operation)).toBe(inputJsonSchema(operation));
  });
});

describe('describeField', () => {
  it('prefers the narrower wording an operation gives a field', () => {
    expect(describeField('ticket.next', 'limit')).toBe(
      'How many tickets to suggest, best first. Default 1.',
    );
    expect(describeField('ticket.list', 'limit')).toBe('At most this many.');
    expect(describeField('ticket.list', 'no_such_field')).toBeUndefined();
  });
});
