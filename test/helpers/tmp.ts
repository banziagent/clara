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
  onTestFinished(() => removeDir(dir));
  return dir;
}

/**
 * Makes a folder that outlives one test, for a `beforeAll` that sets up something several
 * tests read. The caller removes it with `removeDir` in the matching `afterAll`.
 */
export function sharedTempDir(prefix = 'clara-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  // Windows can hold on to a file for a moment after its handle is closed.
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
