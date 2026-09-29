/**
 * One agent in a claim race. It opens the board on disk, says it is ready, waits for the
 * start file and then claims GEN-1 through the operations engine, as `clara claim` will.
 *
 * Usage: claim.ts <dir> <index> <readyFile> <startFile>
 * Exits 0 when it got the ticket, and with the error's exit code when it did not: 3 when a
 * rule refused it, as a lost claim is. Writes `won` or the error code to `result-<index>`
 * beside the board folder.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { systemEnv } from '../../../library/env.js';
import { isClaraError } from '../../../library/errors.js';
import { execute } from '../../../library/ops/engine.js';
import { ticketClaim } from '../../../library/ops/workflow.js';
import { diskStorage } from '../../../library/storage/fs.js';

const [dir, index, ready, start] = process.argv.slice(2) as [string, string, string, string];
const session = { storage: diskStorage(dir), env: systemEnv() };
// Read the board once before the start, as an agent that has been looking at it would.
await session.storage.version();
writeFileSync(ready, '');
while (!existsSync(start)) await sleep(1);

// What happened goes next to the board, for the test to read.
const result = join(dirname(dir), `result-${index}`);
try {
  await execute(ticketClaim, session, `agent:racer-${index}`, { id: 'GEN-1' });
  writeFileSync(result, 'won');
  process.exit(0);
} catch (error) {
  if (isClaraError(error)) {
    writeFileSync(result, error.code);
    process.exit(error.exitCode);
  }
  console.error(error);
  process.exit(1);
}
