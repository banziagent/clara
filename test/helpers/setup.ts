/**
 * Runs before every test file. No test may touch the real home directory, the network or a
 * real agent (E1), so user-level state is pointed at a throwaway folder.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CLARA_HOME = mkdtempSync(join(tmpdir(), 'clara-home-'));
process.env.NO_COLOR = '1';
process.env.TZ = 'UTC';
delete process.env.CLARA_ACTOR;
delete process.env.CLARA_DIR;
