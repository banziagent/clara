/**
 * The tokens a chat used, read from its Claude Code transcript (D-176): each message counts
 * once, by the last of the lines written for it, under the model that answered it.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTranscriptTokens, transcriptTokens } from '../../../cli/transcript.js';
import { tempDir } from '../../helpers/tmp.js';

const FIXTURE = join(import.meta.dirname, '../../fixtures/claude/transcript.jsonl');
const SESSION = '5b1f6f3e-0b7d-4c1e-9d2a-1f0e4f7b8a00';

const WANT = {
  // msg_01A counts once, at its last line; msg_01C after it.
  'claude-sonnet-5-5': { input: 15, output: 240, cache_read: 20000, cache_write: 20400 },
  // The subagent answered on another model.
  'claude-haiku-5-5': { input: 900, output: 40, cache_read: 0, cache_write: 0 },
};

describe('transcriptTokens', () => {
  it('adds up each message once, by model, and skips what does not read', () => {
    const lines = readFileSync(FIXTURE, 'utf8').split('\n');
    expect(transcriptTokens(lines)).toEqual(WANT);
  });

  it('is nothing for a transcript with no messages', () => {
    expect(transcriptTokens(['', '{"type":"user"}'])).toEqual({});
  });

  it('refuses a model name the board would not keep', () => {
    const line = JSON.stringify({
      message: { id: 'm', model: 'claude"; rm -rf', usage: { input_tokens: 5 } },
    });
    expect(transcriptTokens([line])).toEqual({});
  });
});

describe('readTranscriptTokens', () => {
  it('reads the transcript named after the chat’s own session', async () => {
    const dir = tempDir('clara-transcript-');
    const path = join(dir, `${SESSION}.jsonl`);
    copyFileSync(FIXTURE, path);
    expect(await readTranscriptTokens(path, SESSION)).toEqual(WANT);
    // With no session Clara chose, any transcript named as Claude Code names one.
    expect(await readTranscriptTokens(path, undefined)).toEqual(WANT);
  });

  it('reads nothing that is not that transcript', async () => {
    const dir = tempDir('clara-transcript-');
    const other = join(dir, 'notes.jsonl');
    copyFileSync(FIXTURE, other);
    expect(await readTranscriptTokens(other, SESSION)).toBeUndefined();
    expect(await readTranscriptTokens(other, undefined)).toBeUndefined();
    expect(await readTranscriptTokens(`${SESSION}.jsonl`, SESSION)).toBeUndefined();
    expect(await readTranscriptTokens(join(dir, `${SESSION}.jsonl`), SESSION)).toBeUndefined();
    expect(await readTranscriptTokens(dir, SESSION)).toBeUndefined();
    expect(await readTranscriptTokens(42, SESSION)).toBeUndefined();
  });
});
