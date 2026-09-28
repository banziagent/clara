import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as clara from '../../../library/index.js';
import * as claraNode from '../../../library/node.js';
import { FORMAT_VERSION, PACKAGE_NAME, VERSION } from '../../../library/version.js';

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

  it('is published as clara/node', () => {
    expect(pkg.exports['./node']).toEqual({
      types: './dist/types/library/node.d.ts',
      import: './dist/node.js',
      default: './dist/node.js',
    });
  });
});
