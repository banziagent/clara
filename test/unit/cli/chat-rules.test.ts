import { describe, expect, it } from 'vitest';
import { chatDenied, chatRules } from '../../../cli/chat.js';

describe('the chat rules', () => {
  it("open the pull request into the board's base branch, not the repository's default", () => {
    const rules = chatRules('APP-1', 'clara/APP-1-sign-in', 'develop');
    expect(rules).toContain('gh pr create --base develop');
    expect(rules).toContain('never push to `develop`');
  });

  it('name the same base branch whichever tools the chat has', () => {
    expect(chatRules('APP-1', undefined, 'release/2', 'cli')).toContain(
      'gh pr create --base release/2',
    );
  });

  it("open no pull request for a ticket that lands with its epic, and keep off the epic's branch", () => {
    const rules = chatRules('APP-2', 'clara/APP-2-send', 'main', 'mcp', 'clara/epic/APP-1');
    expect(rules).not.toContain('gh pr create');
    expect(rules).toContain('Open no pull request');
    expect(rules).toContain('`clara/epic/APP-1`');
    expect(rules).toContain('never push to `main` or `clara/epic/APP-1`');
  });
});

describe('what a chat may not run', () => {
  it('lets a chat open its own pull request, and keeps it off the base branch', () => {
    const denied = chatDenied('main');
    expect(denied).not.toContain('Bash(gh pr create *)');
    expect(denied).toContain('Bash(git push * main)');
  });

  it("denies a pull request, and pushes to the base or the epic's branch, under land_per epic", () => {
    const denied = chatDenied('main', 'clara/epic/APP-1');
    expect(denied).toContain('Bash(gh pr create *)');
    expect(denied).toContain('Bash(git push * main)');
    expect(denied).toContain('Bash(git push * clara/epic/APP-1)');
    expect(denied).toContain('Bash(git push * *:clara/epic/APP-1)');
    expect(denied).not.toContain('Bash(git push *)');
  });
});
