/** What events say in the feed, on a card and in the live region. */
import { describe, expect, it } from 'vitest';
import { EVENT_KINDS, type Event } from '../../../library/model/types.js';
import { eventSentence, eventText, liveLine } from '../../../web/lib/events.js';
import { card } from './fakes.js';

const event = (
  kind: string,
  data?: Record<string, unknown>,
  actor = 'agent:claude',
  ticket: string | null = 'CLA-12',
): Event => ({
  v: 1,
  id: '01JCLARA0000000000000000000',
  ts: '2026-11-17T12:00:00.000Z',
  actor,
  kind,
  ...(ticket === null ? {} : { ticket }),
  ...(data === undefined ? {} : { data }),
});

describe('eventText', () => {
  it('says what happened in a few words', () => {
    expect(eventText(event('moved', { from: 'todo', to: 'in_review' }))).toBe('moved to In review');
    expect(eventText(event('claimed'))).toBe('claimed');
    expect(eventText(event('released'))).toBe('let go');
    expect(eventText(event('checkpointed', { note: 'x' }))).toBe('saved a checkpoint');
    expect(eventText(event('blocked', { reason: 'r', question: 'Which API?' }))).toBe(
      'asked: “Which API?”',
    );
    expect(eventText(event('blocked', { reason: 'No access' }))).toBe('asked: “No access”');
    expect(eventText(event('answered', { answer: 'The v2 one' }))).toBe('answered: “The v2 one”');
    expect(eventText(event('completed', { summary: 'Done it' }))).toBe('finished: “Done it”');
    expect(eventText(event('created', { title: 'Fix login' }))).toBe('created: “Fix login”');
    expect(eventText(event('assigned', { assignee: 'agent:codex' }))).toBe('assigned to codex');
    expect(eventText(event('assigned', {}))).toBe('unassigned');
    expect(eventText(event('updated', { fields: ['blocked_reason', 'title'] }))).toBe(
      'edited blocked reason, title',
    );
    expect(eventText(event('updated'))).toBe('edited');
    expect(eventText(event('changes_requested', { note: 'Add tests' }))).toBe(
      'asked for changes: “Add tests”',
    );
    expect(eventText(event('sprint_started', { sprint: 'S3' }, 'ada', null))).toBe(
      'started sprint S3',
    );
    expect(eventText(event('release_shipped', { release: 'v1' }, 'ada', null))).toBe(
      'shipped release v1',
    );
    expect(eventText(event('config_changed', {}, 'ada', null))).toBe('changed the settings');
    expect(eventText(event('something_new'))).toBe('something new');
  });

  it('quotes only the first line, cut to length', () => {
    const long = `${'word '.repeat(40)}\nsecond line`;
    const text = eventText(event('commented', { text: long }), 30);
    expect(text.startsWith('commented: “word')).toBe(true);
    expect(text).not.toContain('second');
    expect(text.endsWith('…”')).toBe(true);
    expect(text.length).toBeLessThanOrEqual('commented: “”'.length + 30);
  });

  it('ignores data of the wrong shape instead of failing', () => {
    expect(eventText(event('commented', { text: 42 }))).toBe('commented');
    expect(eventText(event('updated', { fields: 'title' }))).toBe('edited');
  });

  it('has words for every kind of event Clara writes', () => {
    for (const kind of EVENT_KINDS) {
      expect(eventText(event(kind, {})), kind).not.toBe('');
    }
  });
});

describe('eventSentence', () => {
  it('names the actor as the board does and the ticket', () => {
    expect(eventSentence(event('moved', { to: 'in_review' }))).toBe(
      'claude moved CLA-12 to In review',
    );
    expect(eventSentence(event('claimed', {}, 'ada'))).toBe('ada claimed CLA-12');
    expect(eventSentence(event('released'))).toBe('claude let go of CLA-12');
    expect(eventSentence(event('blocked', { question: 'Which?' }))).toBe(
      'claude asked a question on CLA-12',
    );
    expect(eventSentence(event('answered', { answer: 'This' }, 'ada'))).toBe(
      'ada answered the question on CLA-12',
    );
    expect(eventSentence(event('commented', { text: 'Hi' }, 'ada'))).toBe(
      'ada commented on CLA-12',
    );
    expect(eventSentence(event('changes_requested', { note: 'More' }, 'ada'))).toBe(
      'ada asked for changes on CLA-12',
    );
    expect(eventSentence(event('linked', { kind: 'depends_on', target: 'CLA-3' }, 'ada'))).toBe(
      'ada linked on CLA-12',
    );
    expect(eventSentence(event('config_changed', {}, 'ada', null))).toBe(
      'ada changed the settings',
    );
  });
});

describe('liveLine', () => {
  const handoff = 'Vault client written\nNext: the token exchange';

  it('says the newest thing the agent did', () => {
    const finished = event('completed', { summary: 'Cards are tokenised' });
    expect(liveLine(card('CLA-12', { handoff }), finished)).toBe('finished: “Cards are tokenised”');
  });

  it('says the handoff instead of “saved a checkpoint”, or when no event is known', () => {
    expect(liveLine(card('CLA-12', { handoff }), event('checkpointed'))).toBe(
      'Vault client written',
    );
    expect(liveLine(card('CLA-12', { handoff: '\n  Wiring it in  ' }), undefined)).toBe(
      'Wiring it in',
    );
    expect(liveLine(card('CLA-12'), event('checkpointed'))).toBe('saved a checkpoint');
    expect(liveLine(card('CLA-12'), undefined)).toBeUndefined();
  });
});
