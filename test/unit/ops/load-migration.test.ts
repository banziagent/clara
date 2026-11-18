/**
 * A board one format version behind this Clara. The format is at version 1 today, so the
 * test pretends this build writes version 2.
 */
import { describe, expect, it, vi } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import { serializeConfig } from '../../../library/format/config.js';
import { loadBoard } from '../../../library/ops/load.js';
import { memoryStorage } from '../../../library/storage/memory.js';
import { makeConfig } from '../../helpers/factory.js';

vi.mock('../../../library/version.js', () => ({
  VERSION: '0.0.0-dev',
  PACKAGE_NAME: 'clara-ipm',
  FORMAT_VERSION: 2,
}));

describe('a board in an older format', () => {
  it('is refused until it is migrated, with the command that migrates it', async () => {
    const storage = memoryStorage({ 'config.json': serializeConfig(makeConfig({ version: 1 })) });
    const error = await loadBoard(storage).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ClaraError);
    expect(error).toMatchObject({
      code: 'MIGRATION_NEEDED',
      message: 'The board uses format version 1; this Clara writes version 2.',
      details: { board: 1, current: 2 },
    });
    expect((error as ClaraError).hint).toContain('clara migrate');
  });
});
