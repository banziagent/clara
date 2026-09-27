import { describe, expect, it } from 'vitest';
import { memoryLocalStore, memoryStorage } from '../../../library/storage/memory.js';
import { assertSafePrefix, isSafePath, isUnder } from '../../../library/storage/paths.js';
import { localStoreConformance, storageConformance } from '../../conformance/storage.js';

storageConformance('memory', {
  create: async () => memoryStorage(),
  reopen: async (storage) => storage,
});

localStoreConformance('memory', { create: async () => memoryLocalStore() });

describe('memory storage', () => {
  it('starts from the files it is given and keeps the commit messages', async () => {
    const storage = memoryStorage({ 'config.json': '{}\n', 'tickets/GEN-1.md': 'one\n' });
    expect((await storage.read('config.json'))?.content).toBe('{}\n');
    await storage.commit([{ type: 'delete', path: 'tickets/GEN-1.md' }], 'clara: remove');
    expect(storage.snapshot()).toEqual({ 'config.json': '{}\n' });
    expect(storage.messages).toEqual(['clara: remove']);
  });

  it('does not let a caller change stored bytes from outside', async () => {
    const storage = memoryStorage();
    const bytes = new Uint8Array([1, 2, 3]);
    await storage.commit([{ type: 'write', path: 'a.bin', content: bytes }], 'a');
    bytes[0] = 9;
    const read = (await storage.readBytes('a.bin')) as Uint8Array;
    expect(read[0]).toBe(1);
    read[1] = 9;
    expect(((await storage.readBytes('a.bin')) as Uint8Array)[1]).toBe(2);
  });
});

describe('paths', () => {
  it('knows what lies under a folder', () => {
    expect(isUnder('tickets/GEN-1.md', 'tickets')).toBe(true);
    expect(isUnder('ticketsX/GEN-1.md', 'tickets')).toBe(false);
    expect(isUnder('anything', '')).toBe(true);
  });

  it('accepts ordinary board paths and long ones up to the limit', () => {
    expect(isSafePath('tickets/GEN-12.md')).toBe(true);
    expect(isSafePath('attachments/GEN-12/screen shot.png')).toBe(true);
    expect(isSafePath(`docs/${'a'.repeat(200)}`)).toBe(true);
    expect(isSafePath(`docs/${'a'.repeat(201)}`)).toBe(false);
    expect(isSafePath(`${'a/'.repeat(300)}b`)).toBe(false);
    expect(isSafePath('docs/ leading-space.md')).toBe(false);
  });

  it('treats the empty prefix as the whole board', () => {
    expect(assertSafePrefix('')).toBe('');
    expect(assertSafePrefix('/')).toBe('');
    expect(assertSafePrefix('tickets/')).toBe('tickets');
  });
});
