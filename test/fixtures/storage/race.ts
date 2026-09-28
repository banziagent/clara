/**
 * One contender in a commit race. It reads the version, says it is ready, waits for the
 * start file and then commits against the version it read.
 *
 * Usage: race.ts <dir> <index> <readyFile> <startFile>
 * Exits 0 when its commit won, 3 when it was refused with CONFLICT, 1 on anything else.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ClaraError } from '../../../library/errors.js';
import { diskStorage } from '../../../library/storage/fs.js';

const [dir, index, ready, start] = process.argv.slice(2) as [string, string, string, string];
const storage = diskStorage(dir);
const version = await storage.version();
writeFileSync(ready, '');
while (!existsSync(start)) await sleep(1);

try {
  await storage.commit(
    [
      { type: 'write', path: 'tickets/GEN-1.md', content: `holder ${index}\n` },
      { type: 'append', path: 'activity/log.jsonl', content: `claimed ${index}\n` },
    ],
    `claim ${index}`,
    version,
  );
  process.exit(0);
} catch (error) {
  if (error instanceof ClaraError && error.code === 'CONFLICT') process.exit(3);
  console.error(error);
  process.exit(1);
}
