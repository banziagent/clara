/**
 * Makes commits that keep three files in step: after commit n, `pair/left.md` and
 * `pair/right.md` both hold n and `pair/log.jsonl` has n lines. Every commit stops after its
 * first file, so the files really are out of step on disk for a while. The first `<held>`
 * commits stop until the test lets them go on: the script writes `mid-<n>` into the control
 * folder and waits for `go-<n>` to appear there.
 *
 * Usage: writer.ts <dir> <count> <held> <controlDir>
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { diskStorage } from '../../../library/storage/fs.js';

const [dir, count, held, control] = process.argv.slice(2) as [string, string, string, string];
const clock = new Int32Array(new SharedArrayBuffer(4));
/** Waits without giving up the thread, because the middle of a commit cannot await. */
const block = (ms: number): void => {
  Atomics.wait(clock, 0, 0, ms);
};

let n = 0;
const storage = diskStorage(dir, {
  fsync: false,
  onStep: (step) => {
    if (step !== 'applied-one') return;
    if (n > Number(held)) {
      block(2);
      return;
    }
    writeFileSync(join(control, `mid-${n}`), '');
    while (!existsSync(join(control, `go-${n}`))) block(2);
  },
});

for (n = 1; n <= Number(count); n += 1) {
  await storage.commit(
    [
      { type: 'write', path: 'pair/left.md', content: `${n}\n` },
      { type: 'append', path: 'pair/log.jsonl', content: `${n}\n` },
      { type: 'write', path: 'pair/right.md', content: `${n}\n` },
    ],
    `step ${n}`,
  );
  await sleep(3);
}
