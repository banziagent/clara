/**
 * Starts a commit of three files and kills the process at a named point inside it, without
 * any cleanup, as a power cut or `kill -9` would.
 *
 * Usage: crash.ts <dir> <step>
 * Exits 7 at the step. Exits 0 when the step was never reached.
 */
import { diskStorage } from '../../../library/storage/fs.js';

const [dir, point] = process.argv.slice(2) as [string, string];
const storage = diskStorage(dir, {
  onStep: (step) => {
    if (step === point) process.exit(7);
  },
});

await storage.commit(
  [
    { type: 'write', path: 'tickets/GEN-2.md', content: 'new ticket\n' },
    { type: 'append', path: 'activity/log.jsonl', content: 'second\n' },
    { type: 'delete', path: 'tickets/GEN-1.md' },
  ],
  'interrupted',
);
