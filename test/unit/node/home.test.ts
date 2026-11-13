import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claraHome, compiledCodeFolder } from '../../../library/node/home.js';
import { tempDir } from '../../helpers/tmp.js';

describe('claraHome', () => {
  it('is CLARA_HOME when it is set, made absolute', () => {
    // Rooted, so on Windows it is made absolute on the current drive.
    expect(claraHome({ CLARA_HOME: '/srv/clara' })).toBe(resolve('/srv/clara'));
    expect(claraHome({ CLARA_HOME: 'relative/home' })).toBe(join(process.cwd(), 'relative/home'));
  });

  it('is ~/.clara-pm when CLARA_HOME is unset or blank', () => {
    expect(claraHome({})).toBe(join(homedir(), '.clara-pm'));
    expect(claraHome({ CLARA_HOME: '   ' })).toBe(join(homedir(), '.clara-pm'));
  });
});

describe('compiledCodeFolder', () => {
  it('is beside the boards Clara remembers, once that folder exists', () => {
    const home = tempDir('clara-home-');
    const env = { CLARA_HOME: home };
    expect(compiledCodeFolder(['list'], env, existsSync)).toBeUndefined();
    mkdirSync(join(home, 'cache'));
    expect(compiledCodeFolder(['list'], env, existsSync)).toBe(join(home, 'cache', 'node'));
    expect(compiledCodeFolder(['show', 'WEB-2', '--json'], env, existsSync)).toBe(
      join(home, 'cache', 'node'),
    );
  });

  it('is nothing for the demo, wherever its word stands', () => {
    const home = tempDir('clara-home-');
    mkdirSync(join(home, 'cache'));
    const env = { CLARA_HOME: home };
    expect(compiledCodeFolder(['demo'], env, existsSync)).toBeUndefined();
    expect(compiledCodeFolder(['--json', 'demo'], env, existsSync)).toBeUndefined();
    expect(compiledCodeFolder(['-C', 'web', 'demo', '--keep'], env, existsSync)).toBeUndefined();
  });

  it('looks for the folder in CLARA_HOME and nowhere else', () => {
    const asked: string[] = [];
    const exists = (path: string): boolean => {
      asked.push(path);
      return false;
    };
    compiledCodeFolder(['list'], { CLARA_HOME: '/srv/clara' }, exists);
    expect(asked).toEqual([join(resolve('/srv/clara'), 'cache')]);
  });
});
