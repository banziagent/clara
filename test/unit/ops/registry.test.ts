import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as activity from '../../../library/ops/activity.js';
import * as board from '../../../library/ops/board.js';
import * as context from '../../../library/ops/context.js';
import { DOORS } from '../../../library/ops/define.js';
import * as doctor from '../../../library/ops/doctor.js';
import * as project from '../../../library/ops/project.js';
import { findOperation, OPERATIONS, operationsFor } from '../../../library/ops/registry.js';
import * as sprints from '../../../library/ops/sprints.js';
import * as tickets from '../../../library/ops/tickets.js';
import * as workflow from '../../../library/ops/workflow.js';

function looksLikeOperation(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'run' in value && 'doors' in value;
}

describe('the operations registry', () => {
  it('lists every operation the modules define, once each', () => {
    const defined = [activity, board, context, doctor, project, sprints, tickets, workflow].flatMap(
      (module) => Object.values(module).filter(looksLikeOperation),
    );
    expect(new Set(OPERATIONS)).toEqual(new Set(defined));
    const names = OPERATIONS.map((operation) => operation.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('names, titles and describes each one the same way', () => {
    for (const operation of OPERATIONS) {
      const { name, title, description } = operation;
      expect(name, name).toMatch(/^[a-z]+\.[a-z_]+$/);
      expect(title, name).toMatch(/^[A-Z][a-z]+ [^.]*[^.\s]$/);
      expect(title.length, name).toBeLessThanOrEqual(60);
      expect(description, name).toMatch(/^[A-Z`].{30,}[.)]$/s);
    }
  });

  it('keeps the system out of the callers, and offers MCP only what agents may call', () => {
    for (const operation of OPERATIONS) {
      expect(operation.callers.length, operation.name).toBeGreaterThan(0);
      expect(operation.callers, operation.name).not.toContain('system');
      for (const door of operation.doors) expect(DOORS).toContain(door);
      if (operation.doors.includes('mcp')) {
        expect(operation.callers, operation.name).toContain('agent');
      }
    }
  });

  it('marks reads as reads, and keeps board-level flags off them', () => {
    for (const operation of OPERATIONS.filter((candidate) => candidate.readOnly)) {
      expect(operation.undoable, operation.name).toBeUndefined();
      expect(operation.createsBoard, operation.name).toBeUndefined();
      expect(operation.migratesBoard, operation.name).toBeUndefined();
    }
  });

  it('hides only the operation the library calls itself', () => {
    // verify.record stores check results that Clara ran; an agent must not be able to
    // report `passed: true` for checks that never ran (D-033).
    expect(
      OPERATIONS.filter((operation) => operation.doors.length === 0).map((op) => op.name),
    ).toEqual(['verify.record']);
  });

  it('describes every input and output as JSON Schema, for MCP, REST and the docs', () => {
    for (const operation of OPERATIONS) {
      const input = z.toJSONSchema(operation.input as z.ZodType, { io: 'input' });
      const output = z.toJSONSchema(operation.output as z.ZodType, { io: 'output' });
      expect(input.type, operation.name).toBe('object');
      expect(output.type, operation.name).toBe('object');
    }
  });

  it('finds an operation by name, and lists what each door offers', () => {
    expect(findOperation('ticket.claim')?.title).toBe('Claim a ticket');
    expect(findOperation('ticket.delete')).toBeUndefined();
    const sdk = operationsFor('sdk');
    expect(sdk).toHaveLength(OPERATIONS.length - 1);
    expect(operationsFor('mcp').map((operation) => operation.name)).not.toContain('config.set');
  });
});
