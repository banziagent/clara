/** Autocomplete for the filter, from the query language's table of fields. */
import { describe, expect, it } from 'vitest';
import {
  applySuggestion,
  awaitsValue,
  contextOf,
  type SuggestContext,
  suggest,
} from '../../../web/lib/suggest.js';
import { board, card } from './fakes.js';

const context: SuggestContext = {
  people: ['ada', 'bharat'],
  agents: ['agent:claude', 'agent:codex'],
  labels: ['area-web', 'area-cli', 'wontfix'],
  sprints: ['S3', 'S4'],
  epics: [{ id: 'CLA-2', title: 'The board' }],
  releases: ['v0-1'],
};

const labels = (text: string, caret = text.length) =>
  suggest(text, caret, context)?.items.map((item) => item.label);

describe('suggest', () => {
  it('offers fields for a bare word, by name and alias', () => {
    expect(labels('sta')).toEqual(['status:', 'started:']);
    expect(labels('labels')).toEqual(['label:']);
    expect(labels('-assi')).toEqual(['assignee:']);
    expect(suggest('-assi', 5, context)?.from).toBe(1);
    expect(labels('zzz')).toBeUndefined();
  });

  it('offers a field’s values after its operator, and the next one after a comma', () => {
    expect(labels('status:in')).toEqual(['in_progress', 'in_review']);
    expect(labels('status:todo,d')).toEqual(['done']);
    const found = suggest('status:todo,d', 13, context);
    expect(found?.from).toBe(12);
    expect(labels('priority<=p')).toEqual(['p0', 'p1', 'p2', 'p3']);
  });

  it('knows the people, agents, labels, sprints, epics and releases on the board', () => {
    expect(labels('assignee:')).toEqual([
      'me',
      'none',
      'ada',
      'bharat',
      'agent:*',
      'agent:claude',
      'agent:codex',
    ]);
    expect(labels('assignee:agent:c')).toEqual(['agent:claude', 'agent:codex']);
    expect(labels('label:area')).toEqual(['area-web', 'area-cli']);
    expect(labels('sprint:')).toEqual(['active', 'none', 'S3', 'S4']);
    expect(suggest('epic:C', 6, context)?.items[0]).toEqual({
      insert: 'CLA-2',
      label: 'CLA-2',
      detail: 'The board',
    });
    expect(labels('release:v')).toEqual(['v0-1']);
    expect(labels('sort:-pr')).toEqual(['-priority']);
    expect(labels('is:re')).toEqual(['ready']);
  });

  it('works on the word under the caret, and not inside a quoted phrase', () => {
    expect(labels('status:todo pri', 15)).toEqual(['priority:']);
    expect(labels('pri status:todo', 3)).toEqual(['priority:']);
    expect(labels('title:"sta')).toBeUndefined();
    expect(labels('status:todo')).toBeUndefined();
    expect(labels('points>=3')).toBeUndefined();
  });

  it('puts the choice in place, with a space after a value but not after a field', () => {
    const text = 'assignee:me sta';
    const found = suggest(text, text.length, context);
    if (found === undefined) throw new Error('expected suggestions');
    expect(applySuggestion(text, found, found.items[0] as never)).toEqual({
      text: 'assignee:me status:',
      caret: 19,
    });
    const value = 'status:in label:x';
    const again = suggest(value, 9, context);
    if (again === undefined) throw new Error('expected suggestions');
    expect(applySuggestion(value, again, again.items[0] as never)).toEqual({
      text: 'status:in_progress label:x',
      caret: 18,
    });
  });
});

describe('contextOf', () => {
  it('offers the board’s people and whoever is here, its agents, labels in use, sprints, epics and releases', () => {
    const value = board(
      [
        card('CLA-1', { labels: ['web', 'api'], assignee: 'agent:codex' }),
        card('CLA-2', { labels: ['web'], assignee: 'dana' }),
        card('CLA-9', { type: 'epic', title: 'Payments' }),
      ],
      {
        sprints: [{ id: 's2' } as never],
        releases: [{ id: 'v0-2' } as never],
      },
    );
    expect(contextOf(value, 'cleo')).toEqual({
      people: ['ada', 'bharat', 'cleo', 'dana'],
      agents: ['agent:claude', 'agent:codex'],
      labels: ['api', 'web'],
      sprints: ['s2'],
      epics: [{ id: 'CLA-9', title: 'Payments' }],
      releases: ['v0-2'],
    });
    // An agent at the page is not one of the people.
    expect(contextOf(value, 'agent:gemini')).toMatchObject({
      people: ['ada', 'bharat', 'dana'],
      agents: ['agent:claude', 'agent:codex', 'agent:gemini'],
    });
    expect(contextOf(undefined, undefined)).toEqual({
      people: [],
      agents: [],
      labels: [],
      sprints: [],
      epics: [],
      releases: [],
    });
  });
});

describe('awaitsValue', () => {
  it('holds back a query whose last word is a field with no value yet', () => {
    expect(awaitsValue('status:todo assignee:')).toBe(true);
    expect(awaitsValue('points>=')).toBe(true);
    expect(awaitsValue('-(label:')).toBe(true);
    expect(awaitsValue('status:todo')).toBe(false);
    expect(awaitsValue('status:todo ')).toBe(false);
    expect(awaitsValue('refund')).toBe(false);
    expect(awaitsValue('')).toBe(false);
  });
});
