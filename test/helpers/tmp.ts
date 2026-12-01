/** Throwaway folders for tests that touch the disk. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/**
 * Makes a new folder under the system's temp directory and removes it when the running
 * test finishes, whether it passed or not. Call it from inside a test.
 */
export function tempDir(prefix = 'clara-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  // Waits without blocking, so a slow release on Windows does not hold up the test run.
  onTestFinished(() => rm(dir, RELEASE));
  return dir;
}

/**
 * Makes a folder that outlives one test, for a `beforeAll` that sets up something several
 * tests read. The caller removes it with `removeDir` in the matching `afterAll`.
 */
export function sharedTempDir(prefix = 'clara-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/**
 * Writes a file in place of one git made. Git for Windows hides a worktree's `.git` file, and
 * Windows refuses to open a hidden file for writing, so the old one goes first.
 */
export function replaceFile(file: string, content: string): void {
  rmSync(file, { force: true });
  writeFileSync(file, content);
}

/**
 * Windows can hold on to a folder for several seconds after the process that worked in it
 * was killed: CI's Windows runner was seen taking over 5 s. The retries wait up to 12 s in
 * all, inside the 20 s a test's cleanup may take.
 */
const RELEASE = { recursive: true, force: true, maxRetries: 15, retryDelay: 100 } as const;

export function removeDir(dir: string): void {
  rmSync(dir, RELEASE);
}
