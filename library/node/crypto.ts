/**
 * Node's crypto module, loaded the first time something needs it. Only writes to the board
 * need it, and loading it costs a command that only reads about 3 ms of a start-up the brief
 * holds to a budget (D-123).
 */
import { createRequire } from 'node:module';

type Crypto = typeof import('node:crypto');

const load = createRequire(import.meta.url);
let loaded: Crypto | undefined;

export function nodeCrypto(): Crypto {
  loaded ??= load('node:crypto') as Crypto;
  return loaded;
}

/** `n` random bytes as hex, for the names of temporary files and the like. */
export function randomHex(n: number): string {
  return nodeCrypto().randomBytes(n).toString('hex');
}

/** The SHA-256 of `bytes`, as hex. */
export function sha256(bytes: Uint8Array | string): string {
  return nodeCrypto().createHash('sha256').update(bytes).digest('hex');
}
