import { describe, expect, it } from 'vitest';
import { type ActorSources, boardName, resolveActor } from '../../../cli/actor.js';
import { ClaraError } from '../../../library/errors.js';
import { tryParseActor } from '../../../library/model/ids.js';
import { fc } from '../../helpers/property.js';

/** A source that fails the test if Clara asks it, to show a later source is never reached. */
const never = (name: string) => (): string => {
  throw new Error(`${name} was asked, but an earlier source should have answered`);
};

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError, but nothing was thrown');
}

const INVALID_HINT =
  'Use a person\'s name without spaces, such as "sherwin", or "agent:<name>" such as "agent:claude".';

describe('resolveActor', () => {
  it('takes --as first, over CLARA_ACTOR, git and the login name', () => {
    const sources: ActorSources = {
      flag: 'ada',
      env: { CLARA_ACTOR: 'agent:claude' },
      gitName: never('git'),
      loginName: never('login'),
    };
    expect(resolveActor(sources)).toBe('ada');
  });

  it('takes CLARA_ACTOR when there is no --as, before git and the login name', () => {
    expect(
      resolveActor({
        env: { CLARA_ACTOR: 'agent:claude' },
        gitName: never('git'),
        loginName: never('login'),
      }),
    ).toBe('agent:claude');
  });

  it('takes the git name when there is no --as and no CLARA_ACTOR', () => {
    expect(
      resolveActor({ env: {}, gitName: () => 'Ada Lovelace', loginName: never('login') }),
    ).toBe('ada-lovelace');
  });

  it('takes the login name when git has no name', () => {
    expect(resolveActor({ env: {}, gitName: () => undefined, loginName: () => 'ADA' })).toBe('ada');
    expect(resolveActor({ env: {}, loginName: () => 'grace' })).toBe('grace');
  });

  it('skips a git name that cannot be made into a board name', () => {
    for (const name of ['', '   ', '---', 'system', 'agent', '!!!']) {
      expect(resolveActor({ env: {}, gitName: () => name, loginName: () => 'grace' })).toBe(
        'grace',
      );
    }
  });

  it('treats an empty CLARA_ACTOR as not set', () => {
    expect(resolveActor({ env: { CLARA_ACTOR: '' }, gitName: () => 'ada' })).toBe('ada');
  });

  it('falls back to CLARA_ACTOR, not to git, when --as is empty', () => {
    expect(
      resolveActor({ flag: '', env: { CLARA_ACTOR: 'agent:claude' }, gitName: () => 'Ada' }),
    ).toBe('agent:claude');
  });

  it('writes an explicit actor the one way the board does: trimmed, without @', () => {
    expect(resolveActor({ flag: '  ada  ', env: {} })).toBe('ada');
    expect(resolveActor({ flag: '@ada', env: {} })).toBe('ada');
    expect(resolveActor({ env: { CLARA_ACTOR: ' agent:claude ' } })).toBe('agent:claude');
  });

  it('keeps the case of an explicit person name, which is already a board name', () => {
    expect(resolveActor({ flag: 'Ada', env: {} })).toBe('Ada');
    expect(resolveActor({ flag: 'zoë', env: {} })).toBe('zoë');
  });

  it('refuses an --as that is not a person or an agent, naming the flag', () => {
    for (const flag of ['Ada Lovelace', 'system', 'agent:', 'agent:Claude', 'a/b', '@', 'agent']) {
      const error = caught(() =>
        resolveActor({ flag, env: { CLARA_ACTOR: 'agent:claude' }, gitName: () => 'ada' }),
      );
      expect(error.code).toBe('INVALID_INPUT');
      expect(error.exitCode).toBe(2);
      expect(error.message).toBe(`--as "${flag}" is not a valid actor.`);
      expect(error.hint).toBe(INVALID_HINT);
    }
  });

  it('refuses a CLARA_ACTOR that is not a person or an agent, naming the variable', () => {
    const error = caught(() =>
      resolveActor({ env: { CLARA_ACTOR: 'system' }, gitName: () => 'ada' }),
    );
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toBe('CLARA_ACTOR "system" is not a valid actor.');
    expect(error.hint).toBe(INVALID_HINT);
  });

  it('says how to name yourself when no source gives a name', () => {
    for (const sources of [
      { env: {} },
      { env: {}, gitName: () => undefined, loginName: () => undefined },
      { env: { CLARA_ACTOR: '' }, gitName: () => '...', loginName: () => '' },
    ] satisfies ActorSources[]) {
      const error = caught(() => resolveActor(sources));
      expect(error.code).toBe('INVALID_INPUT');
      expect(error.message).toBe('Clara cannot tell who you are.');
      expect(error.hint).toBe(
        'Pass --as <name>, set CLARA_ACTOR, or set your name with `git config user.name`.',
      );
    }
  });

  it('returns an actor the board accepts, or throws a usage error, for any --as', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 50 }), (flag) => {
        let actor: string;
        try {
          actor = resolveActor({ flag, env: {}, gitName: () => 'ada' });
        } catch (error) {
          expect(error).toBeInstanceOf(ClaraError);
          expect((error as ClaraError).code).toBe('INVALID_INPUT');
          return;
        }
        expect(['person', 'agent']).toContain(tryParseActor(actor)?.kind);
      }),
    );
  });
});

describe('boardName', () => {
  it('makes a name as people write it into a board name', () => {
    expect(boardName('Ada Lovelace')).toBe('ada-lovelace');
    expect(boardName('  Ada   Lovelace  ')).toBe('ada-lovelace');
    expect(boardName('Ada\tLovelace')).toBe('ada-lovelace');
  });

  it('drops accents and punctuation', () => {
    expect(boardName('José Núñez')).toBe('jose-nunez');
    expect(boardName('Ångström')).toBe('angstrom');
    expect(boardName("O'Brien, Pat")).toBe('obrien-pat');
    expect(boardName('ﬁona')).toBe('fiona');
  });

  it('keeps letters of any script, dots, dashes and underscores inside the name', () => {
    expect(boardName('李小龙')).toBe('李小龙');
    expect(boardName('ada.l_ove-lace')).toBe('ada.l_ove-lace');
  });

  it('trims dots, dashes and underscores from both ends', () => {
    expect(boardName('.ada.')).toBe('ada');
    expect(boardName('--ada__')).toBe('ada');
  });

  it('cuts a long name to 40 characters without leaving a dash at the end', () => {
    expect(boardName('a'.repeat(60))).toBe('a'.repeat(40));
    expect(boardName(`${'a'.repeat(39)} b`)).toBe('a'.repeat(39));
  });

  it('gives undefined for text that makes no person name', () => {
    for (const text of ['', '   ', '---', '!!!', 'system', 'System', 'agent', 'Agent']) {
      expect(boardName(text)).toBeUndefined();
    }
  });

  it('only ever gives a person name of at most 40 characters, and is stable', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), (text) => {
        const name = boardName(text);
        if (name === undefined) return;
        expect(tryParseActor(name)?.kind).toBe('person');
        expect(name.length).toBeLessThanOrEqual(40);
        expect(boardName(name)).toBe(name);
      }),
    );
  });
});
