/**
 * A worker that makes many unconditional commits. Each one appends a line to a log that all
 * workers share and rewrites the worker's own file.
 *
 * Usage: append.ts <dir> <worker> <count> <readyFile> <startFile>
 * Exits 0 when every commit went through.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { diskStorage } from '../../../library/storage/fs.js';

const [dir, worker, count, ready, start] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
];
// These commits test the lock, not durability, and flushing each one would take seconds.
const storage = diskStorage(dir, { fsync: false });
writeFileSync(ready, '');
while (!existsSync(start)) await sleep(1);

for (let n = 0; n < Number(count); n += 1) {
  await storage.commit(
    [
      {
        type: 'append',
        path: 'activity/log.jsonl',
        content: `${JSON.stringify({ worker, n, text: 'x'.repeat(200) })}\n`,
      },
      { type: 'write', path: `workers/${worker}.md`, content: `${n}\n` },
    ],
    `worker ${worker} line ${n}`,
  );
  // Let the other workers in, so the commits of all of them interleave.
  await sleep(Math.random() * 2);
}
