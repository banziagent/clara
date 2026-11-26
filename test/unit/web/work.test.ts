import { describe, expect, it } from 'vitest';
import { startCommand as opCommand } from '../../../library/ops/chats.js';
import { chatModel, chatWords, startCommand } from '../../../web/views/ticket/work.js';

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

  it('names an agent other than Claude Code, as session.open does (D-169)', () => {
    for (const [agent, model, effort] of [
      ['claude', 'opus', 'max'],
      ['codex', undefined, 'xhigh'],
      ['copilot', 'gpt-5', 'max'],
      ['gemini', 'gemini-2.5-pro', undefined],
    ] as const) {
      expect(startCommand('APP-12', model, effort, agent)).toBe(
        opCommand('APP-12', model, effort, agent),
      );
    }
    expect(startCommand('APP-12', undefined, 'high', 'codex')).toBe(
      'npx clara start APP-12 --agent codex --effort high',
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

  it('says only that a chat on another agent is open, since no hook says what it does', () => {
    expect(chatWords({ state: 'working', agent: 'codex' })).toBe(
      'Codex has a chat open in a terminal',
    );
    expect(chatWords({ state: 'working', agent: 'copilot', last: 'clara_checkpoint' })).toBe(
      'Copilot has a chat open in a terminal. It last saved its progress',
    );
    expect(chatWords({ state: 'ended', agent: 'gemini' })).toBe('The chat ended');
  });

  it('names the agent with the model and effort, and leaves out Claude Code', () => {
    expect(chatModel({ model: 'sonnet', effort: 'high' })).toBe('sonnet, high');
    expect(chatModel({ agent: 'codex', model: 'gpt-5-codex', effort: 'xhigh' })).toBe(
      'Codex gpt-5-codex, xhigh',
    );
    expect(chatModel({ agent: 'gemini' })).toBe('Gemini CLI');
  });
});
