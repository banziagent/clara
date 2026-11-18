import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as clara from '../../../library/index.js';
import * as claraNode from '../../../library/node.js';
import { FORMAT_VERSION, PACKAGE_NAME, VERSION } from '../../../library/version.js';
import { fixture } from '../../helpers/fixtures.js';

const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

describe('version', () => {
  it('reports the version and package name from package.json', () => {
    expect(VERSION).toBe(pkg.version);
    expect(PACKAGE_NAME).toBe(pkg.name);
    expect(FORMAT_VERSION).toBe(1);
  });
});

describe('public API', () => {
  it('exports the same values from the main entry', () => {
    expect(clara.VERSION).toBe(VERSION);
    expect(typeof clara.fail).toBe('function');
    expect(typeof clara.fixedEnv).toBe('function');
  });

  it('exports exactly the names in the golden list', () => {
    // A semver contract: a name that joins or leaves the API is a deliberate change here.
    const names = `${Object.keys(clara).sort().join('\n')}\n`;
    expect(names).toBe(fixture('api/clara.txt'));
  });

  it('exports every operation in the registry, under its own name', () => {
    const exported = new Set<unknown>(Object.values(clara));
    for (const operation of clara.OPERATIONS) expect(exported.has(operation)).toBe(true);
  });

  it('runs the example at the top of the entry file', async () => {
    const session = { storage: clara.memoryStorage(), env: clara.fixedEnv() };
    await clara.execute(clara.projectInit, session, 'sherwin', { key: 'GEN', name: 'Sign-in' });
    const { value } = await clara.execute(clara.ticketCreate, session, 'sherwin', {
      title: 'Email links',
    });
    expect(value.ticket).toMatchObject({ id: 'GEN-1', title: 'Email links', status: 'todo' });
    await clara.execute(clara.ticketClaim, session, 'agent:claude', { id: 'GEN-1' });
    const listed = await clara.execute(clara.ticketList, session, 'sherwin', {
      query: 'assignee:agent:claude',
    });
    expect(listed.value.tickets.map((ticket) => ticket.id)).toEqual(['GEN-1']);
  });
});

describe('Node entry', () => {
  it('re-exports the main entry and adds disk storage', () => {
    const main: Record<string, unknown> = { ...clara };
    const node: Record<string, unknown> = { ...claraNode };
    for (const [name, value] of Object.entries(main)) expect(node[name]).toBe(value);
    expect(typeof claraNode.diskStorage).toBe('function');
    expect(typeof claraNode.diskLocalStore).toBe('function');
    expect('diskStorage' in clara).toBe(false);
  });

  it('is published as clara-ipm/node', () => {
    expect(pkg.exports['./node']).toEqual({
      types: './dist/types/library/node.d.ts',
      import: './dist/node.js',
      default: './dist/node.js',
    });
  });
});
