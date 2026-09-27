/** Reads files under `test/fixtures`. Golden files are compared byte for byte. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function fixturePath(relative: string): string {
  return fileURLToPath(new URL(`../fixtures/${relative}`, import.meta.url));
}

export function fixture(relative: string): string {
  return readFileSync(fixturePath(relative), 'utf8');
}
