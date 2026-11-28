/** What events say in the feed, on a card and in the live region. */
import { describe, expect, it } from 'vitest';
import { EVENT_KINDS, type Event } from '../../../library/model/types.js';
import {
  eventNote,
  eventParts,
  eventSentence,
  eventText,
  liveLine,
} from '../../../web/lib/events.js';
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
    expect(eventText(event('chat_ended', { duration_s: 600 }))).toBe('closed a chat after 10 min');
    expect(
      eventText(
        event('chat_ended', {
          duration_s: 600,
          tokens: {
            'claude-sonnet-5-5': { input: 1000, output: 200, cache_read: 40_000, cache_write: 0 },
            'claude-haiku-5-5': { input: 50, output: 10, cache_read: 0, cache_write: 0 },
          },
        }),
      ),
    ).toBe('closed a chat after 10 min, 41k tokens used');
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

  it('says what a checkpoint, a link, a check and an archive did', () => {
    expect(eventText(event('checkpointed', { handoff: true, ticked: [1, 2] }))).toBe(
      'wrote a handoff and ticked criteria 1, 2',
    );
    expect(eventText(event('checkpointed', { unticked: [3] }))).toBe('cleared criterion 3');
    expect(eventText(event('linked', { kind: 'depends_on', target: 'CLA-3' }))).toBe(
      'made it depend on CLA-3',
    );
    expect(eventText(event('unlinked', { kind: 'depends_on', target: 'CLA-3' }))).toBe(
      'took away its dependency on CLA-3',
    );
    expect(eventText(event('linked', { kind: 'relates', target: 'CLA-4' }))).toBe(
      'linked it to CLA-4',
    );
    expect(eventText(event('linked', { kind: 'duplicates', target: 'CLA-5' }))).toBe(
      'marked it a duplicate of CLA-5',
    );
    expect(eventText(event('verified', { passed: true }))).toBe('passed its checks');
    expect(eventText(event('verified', { passed: false }))).toBe('failed its checks');
    expect(eventText(event('archived', { status: 'done' }))).toBe('archived it');
  });

  it('quotes only the first line, cut to length', () => {
    const long = `${'word '.repeat(40)}\nsecond line`;
    const text = eventText(event('commented', { text: long }), 30);
    expect(text.startsWith('commented: “word')).toBe(true);
    expect(text).not.toContain('second');
    expect(text.endsWith('…”')).toBe(true);
    expect(text.length).toBeLessThanOrEqual('commented: “”'.length + 30);
  });

  it('leaves the words out when asked, for a timeline that shows them below', () => {
    expect(eventText(event('commented', { text: 'Hi' }), 80, false)).toBe('commented');
    expect(eventText(event('blocked', { question: 'Which?' }), 80, false)).toBe('asked');
    expect(eventText(event('approved', { note: 'Nice' }), 80, false)).toBe('approved');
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

describe('eventNote', () => {
  it('gives the whole text an event carries, and nothing for one that carries none', () => {
    expect(eventNote(event('commented', { text: 'Line one\nline two' }))).toBe(
      'Line one\nline two',
    );
    expect(eventNote(event('blocked', { reason: 'r', question: 'Which API?' }))).toBe('Which API?');
    expect(eventNote(event('blocked', { reason: 'No access' }))).toBe('No access');
    expect(eventNote(event('answered', { answer: 'v2' }))).toBe('v2');
    expect(eventNote(event('completed', { summary: 'Done' }))).toBe('Done');
    expect(eventNote(event('rejected', { note: 'Out of scope' }))).toBe('Out of scope');
    expect(eventNote(event('approved', {}))).toBeUndefined();
    expect(eventNote(event('commented', { text: '  ' }))).toBeUndefined();
    expect(eventNote(event('moved', { to: 'done' }))).toBeUndefined();
  });
});

describe('eventSentence', () => {
  it('names the actor as the board does and the ticket', () => {
    expect(eventSentence(event('moved', { to: 'in_review' }))).toBe(
      'claude moved CLA-12 to In review',
    );
    expect(eventSentence(event('moved', { to: 'done', via: 'merge' }, 'grace-hopper'))).toBe(
      'grace-hopper moved CLA-12 to Done with a merge',
    );
    expect(
      eventSentence(event('synced', { commits: [{ sha: 'a' }], branches: ['fix-it'] }, 'system')),
    ).toBe('system linked 1 commit and the branch fix-it to CLA-12');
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
      'ada made CLA-12 depend on CLA-3',
    );
    expect(eventSentence(event('verified', { passed: true }, 'ada'))).toBe(
      'CLA-12 passed its checks (ada)',
    );
    expect(eventSentence(event('config_changed', {}, 'ada', null))).toBe(
      'ada changed the settings',
    );
    expect(eventSentence(event('run_started', { agent: 'agent:claude' }, 'ada'))).toBe(
      'ada started claude on CLA-12',
    );
    expect(
      eventSentence(event('run_finished', { agent: 'agent:claude', outcome: 'review' }, 'ada')),
    ).toBe('ada ran claude on CLA-12: ready for review');
  });

  it('says how a run started and ended', () => {
    expect(eventText(event('run_started', { agent: 'agent:codex', resumes: true }))).toBe(
      'resumed codex',
    );
    expect(eventText(event('run_started', {}))).toBe('started an agent');
    expect(eventText(event('run_finished', { agent: 'agent:codex', outcome: 'limit' }))).toBe(
      'ran codex: stopped at a limit',
    );
    expect(eventText(event('run_finished', { agent: 'agent:codex', outcome: 'odd' }))).toBe(
      'ran codex',
    );
    expect(eventParts(event('run_finished', { agent: 'agent:codex', outcome: 'crashed' }))).toEqual(
      { before: 'ran codex on', after: ': crashed' },
    );
    expect(eventParts(event('run_finished', {}))).toEqual({ before: 'ran an agent on', after: '' });
    expect(eventParts(event('run_started', { agent: 'agent:codex' }))).toEqual({
      before: 'started codex on',
      after: '',
    });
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

describe('eventParts', () => {
  const line = (e: Event) => {
    const { before, after } = eventParts(e);
    return `${before} [${e.ticket ?? ''}]${after}`;
  };

  it('puts the ticket where it falls in the sentence', () => {
    expect(line(event('moved', { to: 'in_review' }))).toBe('moved [CLA-12] to In review');
    expect(line(event('claimed'))).toBe('claimed [CLA-12]');
    expect(line(event('released'))).toBe('let go of [CLA-12]');
    expect(line(event('created', { title: 'Fix login' }))).toBe('created [CLA-12]: “Fix login”');
    expect(line(event('completed', { summary: 'Done it' }))).toBe('finished [CLA-12]: “Done it”');
    expect(line(event('approved', { note: 'Nice' }))).toBe('approved [CLA-12]: “Nice”');
    expect(line(event('approved'))).toBe('approved [CLA-12]');
    expect(line(event('archived', { status: 'done' }))).toBe('archived [CLA-12]');
    expect(line(event('blocked', { question: 'Which API?' }))).toBe(
      'asked about [CLA-12]: “Which API?”',
    );
    expect(line(event('answered', { answer: 'v2' }))).toBe(
      'answered the question on [CLA-12]: “v2”',
    );
    expect(line(event('commented', { text: 'Hi' }))).toBe('commented on [CLA-12]: “Hi”');
    expect(line(event('changes_requested', { note: 'Tests' }))).toBe(
      'asked for changes on [CLA-12]: “Tests”',
    );
    expect(line(event('verified', { passed: true }))).toBe('ran the checks on [CLA-12]: passed');
    expect(line(event('verified', { passed: false }))).toBe('ran the checks on [CLA-12]: failed');
    expect(line(event('assigned', { assignee: 'agent:codex' }))).toBe('assigned [CLA-12] to codex');
    expect(line(event('assigned', {}))).toBe('unassigned [CLA-12]');
    expect(line(event('renumbered', { old_id: 'CLA-9' }))).toBe('renumbered [CLA-12] from CLA-9');
    expect(line(event('moved', { to: 'done', via: 'merge' }))).toBe(
      'moved [CLA-12] to Done with a merge',
    );
  });

  it('puts the ticket where a sync says it, whatever its branches are called', () => {
    const synced = (data: Record<string, unknown>) => line(event('synced', data, 'system'));
    expect(synced({ commits: [{ sha: 'a' }, { sha: 'b' }], branches: [] })).toBe(
      'linked 2 commits to [CLA-12]',
    );
    // A branch whose name holds "it" is a name, not the ticket.
    expect(synced({ commits: [], branches: ['fix-it', 'it'] })).toBe(
      'linked the branches fix-it and it to [CLA-12]',
    );
    expect(synced({ commits: [], branches: [], landed: ['a'] })).toBe(
      'saw a commit that closes [CLA-12] land',
    );
    expect(synced({})).toBe('followed git on [CLA-12]');
  });

  it('says what an edit changed from and to, and the reason given (D-161)', () => {
    const moved = event('updated', {
      fields: ['sprint', 'points', 'body'],
      from: { sprint: 'SPR-1', points: null },
      to: { sprint: 'SPR-2', points: 5 },
      why: 'The API is late.',
    });
    expect(eventText(moved)).toBe(
      'edited sprint “SPR-1” to “SPR-2”, points none to 5, body, because “The API is late.”',
    );
    expect(line(moved)).toBe(
      'edited [CLA-12]: sprint “SPR-1” to “SPR-2”, points none to 5, body, because “The API is late.”',
    );
    // The timeline shows the reason in full below, so the line leaves it out.
    expect(eventText(moved, 80, false)).toBe(
      'edited sprint “SPR-1” to “SPR-2”, points none to 5, body',
    );
    expect(eventNote(moved)).toBe('The API is late.');
    expect(eventText(event('moved', { from: 'todo', to: 'backlog', why: 'Not this month' }))).toBe(
      'moved to Backlog, because “Not this month”',
    );
    expect(
      eventText(
        event('sprint_updated', {
          sprint: 'SPR-2',
          fields: ['end'],
          from: { end: '2026-12-01' },
          to: { end: '2026-12-08' },
        }),
      ),
    ).toBe('updated sprint SPR-2: end “2026-12-01” to “2026-12-08”');
    expect(
      eventText(
        event('refined', {
          fields: ['title', 'body'],
          first: true,
          from: { title: 'fix login' },
          to: { title: 'Sign-in keeps the session' },
        }),
      ),
    ).toBe('refined it, keeping the original: title “fix login” to “Sign-in keeps the session”');
    expect(eventSentence(event('refined', { fields: ['body'] }))).toBe('claude refined CLA-12');
  });

  it('names the fields edited, and where a sentence says it or its', () => {
    expect(line(event('updated', { fields: ['title'] }))).toBe('edited the title of [CLA-12]');
    expect(line(event('updated', { fields: ['title', 'points', 'blocked_reason'] }))).toBe(
      'edited the title, points and blocked reason of [CLA-12]',
    );
    expect(line(event('updated', { fields: 'title' }))).toBe('edited [CLA-12]');
    expect(line(event('ranked'))).toBe('reordered [CLA-12]');
    expect(line(event('linked', { kind: 'depends_on', target: 'CLA-3' }))).toBe(
      'made [CLA-12] depend on CLA-3',
    );
    expect(line(event('unlinked', { kind: 'depends_on', target: 'CLA-3' }))).toBe(
      'took away [CLA-12]’s dependency on CLA-3',
    );
    expect(line(event('checkpointed', { handoff: true }))).toBe('wrote a handoff on [CLA-12]');
  });

  it('leaves an event with no ticket whole', () => {
    expect(eventParts(event('sprint_started', { sprint: 'S3' }, 'ada', null))).toEqual({
      before: 'started sprint S3',
      after: '',
    });
  });

  it('says what an undo, a setting and the idea changed', () => {
    expect(
      eventText(event('undone', { op: 'ticket.create', tickets: ['CLA-4'] }, 'ada', null)),
    ).toBe('undid a change to CLA-4');
    expect(eventText(event('undone', { op: 'config.set' }, 'ada', null))).toBe('undid a change');
    expect(eventText(event('config_changed', { setting: 'review.mode' }, 'ada', null))).toBe(
      'changed the setting review.mode',
    );
    expect(eventText(event('doc_saved', { path: 'idea.md' }, 'ada', null))).toBe('edited the idea');
    expect(eventText(event('doc_saved', { path: 'notes.md' }, 'ada', null))).toBe('saved notes.md');
  });

  it('names the playbook or decision proposed, accepted or rejected, and keeps the reason', () => {
    const playbook = { kind: 'playbook', name: 'run-migrations', title: 'Run migrations' };
    expect(eventText(event('knowledge_proposed', playbook, 'agent:claude', null))).toBe(
      'proposed a playbook: “Run migrations”',
    );
    expect(
      eventText(event('knowledge_accepted', { ...playbook, kind: 'decision' }, 'ada', null)),
    ).toBe('accepted the decision: “Run migrations”');
    const rejected = event(
      'knowledge_rejected',
      { ...playbook, reason: 'The README says it.' },
      'ada',
      null,
    );
    expect(eventText(rejected, 80, false)).toBe('rejected the draft playbook');
    expect(eventNote(rejected)).toBe('The README says it.');
  });

  it('says what applying a plan put on the board', () => {
    const applied = event(
      'plan_applied',
      { plan: 'P', created: ['CLA-4', 'CLA-5'], changed: ['CLA-1'], archived: ['CLA-3'] },
      'ada',
      null,
    );
    expect(eventText(applied)).toBe('applied a plan: 2 new tickets, 1 changed, 1 archived');
    expect(eventSentence(applied)).toBe('ada applied a plan: 2 new tickets, 1 changed, 1 archived');
    expect(eventText(event('plan_applied', { created: ['CLA-4'] }, 'ada', null))).toBe(
      'applied a plan: 1 new ticket',
    );
    expect(eventText(event('plan_applied', {}, 'ada', null))).toBe('applied a plan');
    // An agent applies a plan only with the person's words, which the log shows (D-173).
    expect(
      eventText(
        event('plan_applied', { created: ['CLA-4'], said: 'Yes, go.' }, 'agent:claude', null),
      ),
    ).toBe('applied a plan: 1 new ticket, as asked: “Yes, go.”');
  });
});
