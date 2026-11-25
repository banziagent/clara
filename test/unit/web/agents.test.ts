/** The Agents page's chat list (D-164). */
import { describe, expect, it } from 'vitest';
import type { Chat } from '../../../web/client/types.js';
import { asShown, FIRST_WORDS, openFirst } from '../../../web/views/agents/agents.js';

const chat = (fields: Partial<Chat>): Chat => ({
  id: 'c-1',
  role: 'ticket',
  ticket: 'APP-1',
  actor: 'agent:claude',
  cwd: '/work',
  state: 'working',
  started: '2026-11-25T10:00:00.000Z',
  seen: '2026-11-25T10:05:00.000Z',
  calls: 3,
  live: true,
  ...fields,
});

describe('a chat in the list', () => {
  it('shows an open chat as it is', () => {
    expect(asShown(chat({ state: 'waiting' })).state).toBe('waiting');
    expect(asShown(chat({ state: 'working' })).state).toBe('working');
  });

  it('shows a chat whose process is gone as ended, whatever its record last said', () => {
    // A terminal closed without the wrapper writing the end leaves "working" behind.
    const gone = chat({ state: 'working', live: false });
    expect(asShown(gone).state).toBe('ended');
    expect(gone.state).toBe('working');
    expect(asShown(chat({ state: 'ended', live: false })).state).toBe('ended');
  });
});

describe('what to say to Claude Code', () => {
  it('is one sentence that names Clara', () => {
    expect(FIRST_WORDS).toMatch(/^Use Clara .+\.$/);
  });
});

describe('the open chats', () => {
  it('lists those waiting for the person first, then the newest, and leaves out the closed', () => {
    const list = openFirst([
      chat({ id: 'old', started: '2026-11-25T09:00:00.000Z' }),
      chat({ id: 'gone', live: false }),
      chat({ id: 'new', started: '2026-11-25T11:00:00.000Z' }),
      chat({ id: 'asks', state: 'waiting', started: '2026-11-25T08:00:00.000Z' }),
    ]);
    expect(list.map((one) => one.id)).toEqual(['asks', 'new', 'old']);
  });
});
