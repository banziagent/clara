/** Throwaway folders for tests that touch the disk. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/**
 * Makes a new folder under the system's temp directory and removes it when the running
 * test finishes, whether it passed or not. Call it from inside a test.
 */
export function tempDir(prefix = 'clara-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => {
    // Windows can hold on to a file for a moment after its handle is closed.
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return dir;
}
