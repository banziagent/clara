/**
 * Which events a `notify` target is sent (SPEC D14), the names doctor reports as matching
 * none, and how a webhook is named where its secret could be read.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  eventsFor,
  NOTIFY_EVENTS,
  notifyMatches,
  unknownNotifyEvents,
  webhookLabel,
} from '../../../library/model/notify.js';
import { EVENT_KINDS, type Event, STATUSES } from '../../../library/model/types.js';
import { makeConfig } from '../../helpers/factory.js';

let next = 0;
const event = (
  kind: string,
  data?: Record<string, unknown>,
  ticket: string | null = 'GEN-1',
): Event => ({
  v: 1,
  id: `01J${String(next++).padStart(23, '0')}`,
  ts: '2026-11-24T09:00:00Z',
  actor: 'agent:claude',
  kind,
  ...(ticket === null ? {} : { ticket }),
  ...(data === undefined ? {} : { data }),
});

describe('notify event names', () => {
  it('knows every event kind, every status and the two derived names', () => {
    for (const kind of EVENT_KINDS) expect(NOTIFY_EVENTS).toContain(kind);
    for (const status of STATUSES) expect(NOTIFY_EVENTS).toContain(status);
    expect(NOTIFY_EVENTS).toContain('run_failed');
    expect(NOTIFY_EVENTS).toContain('mentioned');
    expect(new Set(NOTIFY_EVENTS).size).toBe(NOTIFY_EVENTS.length);
  });

  it('are each listed in docs/FORMAT.md, where doctor sends a person', () => {
    const page = readFileSync(new URL('../../../docs/FORMAT.md', import.meta.url), 'utf8');
    const section = page.slice(page.indexOf('### `notify`'), page.indexOf('### `automations`'));
    for (const name of NOTIFY_EVENTS) expect(section, name).toContain(`\`${name}\``);
  });

  it('matches an event by its kind', () => {
    expect(notifyMatches('commented', event('commented', { text: 'hi' }))).toBe(true);
    expect(notifyMatches('claimed', event('commented', { text: 'hi' }))).toBe(false);
  });

  it('matches a status when a ticket moves into it, however it got there', () => {
    expect(
      notifyMatches('in_review', event('completed', { from: 'in_progress', to: 'in_review' })),
    ).toBe(true);
    expect(notifyMatches('in_review', event('moved', { from: 'todo', to: 'in_review' }))).toBe(
      true,
    );
    expect(notifyMatches('done', event('approved', { from: 'in_review', to: 'done' }))).toBe(true);
    expect(notifyMatches('done', event('moved', { from: 'in_review', to: 'in_progress' }))).toBe(
      false,
    );
    // Already there: an edit that names the status it keeps is no move into it.
    expect(notifyMatches('done', event('moved', { from: 'done', to: 'done' }))).toBe(false);
    // A board-wide event carries no ticket's move.
    expect(notifyMatches('done', event('sprint_closed', { to: 'done' }, null))).toBe(false);
  });

  it('matches blocked both as the kind and as a move into the status', () => {
    expect(notifyMatches('blocked', event('blocked', { question: 'Which bank?' }))).toBe(true);
    expect(notifyMatches('blocked', event('moved', { from: 'todo', to: 'blocked' }))).toBe(true);
  });

  it('calls a run that failed, crashed or hit a limit run_failed, and no other', () => {
    for (const outcome of ['failed', 'crashed', 'limit']) {
      expect(notifyMatches('run_failed', event('run_finished', { outcome }))).toBe(true);
    }
    for (const outcome of ['review', 'blocked', 'stopped', 'approved']) {
      expect(notifyMatches('run_failed', event('run_finished', { outcome }))).toBe(false);
    }
  });

  it('calls a comment that names someone mentioned', () => {
    expect(
      notifyMatches('mentioned', event('commented', { text: '@grace', mentions: ['grace'] })),
    ).toBe(true);
    expect(notifyMatches('mentioned', event('commented', { text: 'no one' }))).toBe(false);
    expect(notifyMatches('mentioned', event('commented', { mentions: [] }))).toBe(false);
  });

  it('picks the events of a change a target waits for, in order', () => {
    const made = event('created', { title: 'A' });
    const asked = event('blocked', { question: 'Q' });
    const moved = event('moved', { from: 'in_review', to: 'done' });
    expect(eventsFor(['blocked', 'done'], [made, asked, moved])).toEqual([asked, moved]);
    expect(eventsFor(['released'], [made, asked, moved])).toEqual([]);
  });

  it('reports a name that matches nothing, with the one it likely meant', () => {
    const config = makeConfig({
      notify: [
        { on: ['blocked', 'in_reveiw'], webhook: 'env:HOOK', format: 'slack' },
        { on: ['created', 'zzzzzz'], webhook: 'env:OTHER', format: 'json' },
      ],
    });
    expect(unknownNotifyEvents(config)).toEqual([
      { target: 1, name: 'in_reveiw', meant: 'in_review' },
      { target: 2, name: 'zzzzzz' },
    ]);
    expect(unknownNotifyEvents(makeConfig())).toEqual([]);
  });
});

describe('webhookLabel', () => {
  it('names a webhook by its host, never by the path or query that let a message in', () => {
    expect(webhookLabel('https://hooks.slack.com/services/T000/B000/XXXXsecret')).toBe(
      'https://hooks.slack.com/…',
    );
    expect(
      webhookLabel('https://api.telegram.org/bot123:ABCsecret/sendMessage?chat_id=-1001'),
    ).toBe('https://api.telegram.org/…');
    expect(webhookLabel('https://example.com/?token=secret')).toBe('https://example.com/…');
    expect(webhookLabel('https://example.com')).toBe('https://example.com');
    expect(webhookLabel('http://127.0.0.1:8080/hook')).toBe('http://127.0.0.1:8080/…');
  });

  it('names an address in the environment by its variable, and a broken one by neither', () => {
    expect(webhookLabel('env:SLACK_WEBHOOK')).toBe('the address in SLACK_WEBHOOK');
    expect(webhookLabel('https://[not')).toBe('an address that is not one');
  });
});
