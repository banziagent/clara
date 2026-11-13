/** The docs view's facts (web/views/docs/facts.ts): the address, the grouping and the reach. */
import { describe, expect, it } from 'vitest';
import type { NoteSummary, PageSummary } from '../../../library/ops/knowledge.js';
import { docParam, groupDocs, noDocs, parseDoc, reachLead } from '../../../web/views/docs/facts.js';

function note(over: Partial<NoteSummary> & Pick<NoteSummary, 'kind' | 'name'>): NoteSummary {
  return {
    path: `${over.kind}s/${over.name}.md`,
    title: over.name,
    status: 'accepted',
    labels: [],
    tickets: [],
    files: [],
    ...over,
  };
}

const page = (name: string, title: string, in_context = false): PageSummary => ({
  name,
  path: `docs/${name}.md`,
  title,
  in_context,
});

describe('parseDoc', () => {
  it('reads the kind and the name a link names, and writes them back the same', () => {
    for (const value of [
      'playbook/run-migrations',
      'decision/money-is-cents',
      'page/conventions',
    ]) {
      const doc = parseDoc(value);
      expect(doc).toBeDefined();
      expect(docParam(doc as NonNullable<typeof doc>)).toBe(value);
    }
    expect(parseDoc('page/sign-in.v2')).toEqual({ kind: 'page', name: 'sign-in.v2' });
  });

  it('names no doc for a kind it does not know or a name no file could have', () => {
    for (const value of [
      undefined,
      '',
      'conventions',
      'ticket/CLA-2',
      'page/',
      'page/../config',
      'page/a..b',
      'page/docs/x',
      'page/-lead',
      'page/trail-',
      'page/has space',
      `page/${'a'.repeat(65)}`,
      'Playbook/run-migrations',
    ]) {
      expect(parseDoc(value), String(value)).toBeUndefined();
    }
  });
});

describe('groupDocs', () => {
  it('puts the drafts first, the longest waiting first, and sorts the rest by title', () => {
    const notes = [
      note({ kind: 'decision', name: 'money-is-cents', title: 'Money is kept in cents' }),
      note({ kind: 'playbook', name: 'deploy', title: 'Deploy a release' }),
      note({ kind: 'playbook', name: 'b', title: 'Step 10' }),
      note({ kind: 'playbook', name: 'a', title: 'step 9' }),
      note({ kind: 'playbook', name: 'late', status: 'draft', created: '2026-11-18T10:00:00Z' }),
      note({ kind: 'decision', name: 'early', status: 'draft', created: '2026-11-17T10:00:00Z' }),
      note({ kind: 'decision', name: 'tie', status: 'draft', created: '2026-11-18T10:00:00Z' }),
    ];
    const pages = [page('conventions', 'How we work', true), page('sign-in-spec', 'Sign-in')];
    const groups = groupDocs(notes, pages);
    expect(groups.drafts.map((n) => n.name)).toEqual(['early', 'tie', 'late']);
    expect(groups.playbooks.map((n) => n.title)).toEqual(['Deploy a release', 'step 9', 'Step 10']);
    expect(groups.decisions.map((n) => n.name)).toEqual(['money-is-cents']);
    expect(groups.pages.map((p) => p.name)).toEqual(['conventions', 'sign-in-spec']);
    expect(noDocs(groups)).toBe(false);
  });

  it('knows when nothing at all is written down', () => {
    expect(noDocs(groupDocs([], []))).toBe(true);
    expect(noDocs(groupDocs([], [page('conventions', 'Conventions', true)]))).toBe(false);
  });
});

describe('reachLead', () => {
  it('says whether a note reaches anyone, and that a draft reaches nobody until accepted', () => {
    const named = { tickets: ['CLA-2'], labels: [], files: [] };
    const none = { tickets: [], labels: [], files: [] };
    expect(reachLead({ status: 'draft', ...named })).toBe(
      'Once accepted, it goes to the agents working on:',
    );
    expect(reachLead({ status: 'accepted', ...named })).toBe('It goes to the agents working on:');
    expect(reachLead({ status: 'accepted', ...none, labels: ['auth'] })).toBe(
      'It goes to the agents working on:',
    );
    expect(reachLead({ status: 'draft', ...none })).toMatch(
      /even accepted it would reach no agent/,
    );
    expect(reachLead({ status: 'accepted', ...none })).toMatch(/so it reaches no agent\.$/);
  });
});
