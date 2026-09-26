import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as clara from '../../../library/index.js';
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
