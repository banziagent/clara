import { describe, expect, it } from 'vitest';
import { startCommand as opCommand } from '../../../library/ops/chats.js';
import { chatWords, startCommand } from '../../../web/views/ticket/work.js';

describe("a ticket's start command", () => {
  it('is the one session.open gives, with a model and an effort when chosen', () => {
    for (const [model, effort] of [
      [undefined, undefined],
      ['sonnet', undefined],
      [undefined, 'xhigh'],
      ['claude-sonnet-5-5', 'max'],
    ] as const) {
      expect(startCommand('APP-12', model, effort)).toBe(opCommand('APP-12', model, effort));
    }
    expect(startCommand('APP-12', 'sonnet', 'xhigh')).toBe(
      'npx clara start APP-12 --model sonnet --effort xhigh',
    );
  });
});

describe("a chat's words", () => {
  it('says what Claude is doing, and the last thing it did with Clara', () => {
    expect(chatWords({ state: 'working' })).toBe('Claude is working');
    expect(chatWords({ state: 'waiting', last: 'clara_block' })).toBe(
      'Claude is waiting for you in its terminal. It last asked a question',
    );
    expect(chatWords({ state: 'ended', last: 'clara_complete' })).toBe(
      'The chat ended. It last handed the work in',
    );
    expect(chatWords({ state: 'working', last: 'clara_search' })).toBe(
      'Claude is working. It last called clara_search',
    );
  });
});
