import { describe, expect, it } from 'vitest';
import { ClaraError } from '../../../library/errors.js';
import {
  parseAgent,
  parseNote,
  parseRelease,
  parseSprint,
  serializeAgent,
  serializeNote,
  serializeRelease,
  serializeSprint,
} from '../../../library/format/records.js';
import { defaultAgent } from '../../../library/model/defaults.js';
import { fixture } from '../../helpers/fixtures.js';

function caught(run: () => unknown): ClaraError {
  try {
    run();
  } catch (error) {
    if (error instanceof ClaraError) return error;
    throw error;
  }
  throw new Error('expected a ClaraError');
}

describe('sprint files', () => {
  it('reads a closed sprint with its commitment and result', () => {
    expect(parseSprint(fixture('format/sprint.md'))).toEqual({
      id: 'S2',
      name: 'Sign-in works end to end',
      goal: 'A new person can sign in with an email code',
      status: 'closed',
      start: '2026-11-16',
      end: '2026-11-27',
      started: '2026-11-16T09:00:00Z',
      closed: '2026-11-27T17:30:00Z',
      commitment: { tickets: ['GEN-9', 'GEN-12', 'GEN-40'], points: 8.5 },
      result: { done: ['GEN-9', 'GEN-12'], points: 8, returned: ['GEN-40'] },
      created: '2026-11-13T15:20:00Z',
      body: '## Report\n\nTwo of three tickets shipped. GEN-40 went back to the backlog: blocked on the mail provider.',
    });
  });

  it('writes it back without changing a byte', () => {
    const golden = fixture('format/sprint.md');
    expect(serializeSprint(parseSprint(golden))).toBe(golden);
  });

  it('reads a sprint that has only been planned', () => {
    const text =
      '---\nid: S3\nname: Billing\ncreated: 2026-11-28T09:00:00+01:00\nvelocity_target: 12\n---\n';
    const sprint = parseSprint(text);
    expect(sprint).toEqual({
      id: 'S3',
      name: 'Billing',
      status: 'planned',
      created: '2026-11-28T08:00:00Z',
      body: '',
      extra: { velocity_target: 12 },
    });
    expect(serializeSprint(sprint)).toBe(
      '---\nid: S3\nname: Billing\nstatus: planned\ncreated: 2026-11-28T08:00:00Z\nvelocity_target: 12\n---\n',
    );
  });

  it('refuses a sprint with a bad id or status', () => {
    const error = caught(() =>
      parseSprint(
        '---\nid: sprint-3\nname: Billing\nstatus: live\ncreated: 2026-11-28T09:00:00Z\n---\n',
      ),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain("The sprint's front matter is not valid.");
  });
});

describe('release files', () => {
  it('reads a release', () => {
    expect(parseRelease(fixture('format/release.md'))).toEqual({
      id: 'v0.2.0',
      name: 'Sign-in',
      status: 'released',
      date: '2026-12-01',
      released: '2026-12-01T16:00:00Z',
      created: '2026-11-16T18:02:11Z',
      body: '## Changes\n\n- GEN-12 Add email sign-in',
    });
  });

  it('writes it back without changing a byte', () => {
    const golden = fixture('format/release.md');
    expect(serializeRelease(parseRelease(golden))).toBe(golden);
  });

  it('reads a release that is only a name so far, and keeps keys it does not know', () => {
    const release = parseRelease(
      '---\nid: v0.3.0\ncreated: 2026-12-02T10:00:00Z\ncodename: heron\n---\n',
    );
    expect(release).toEqual({
      id: 'v0.3.0',
      status: 'planned',
      created: '2026-12-02T10:00:00Z',
      body: '',
      extra: { codename: 'heron' },
    });
    expect(serializeRelease(release)).toBe(
      '---\nid: v0.3.0\nstatus: planned\ncreated: 2026-12-02T10:00:00Z\ncodename: heron\n---\n',
    );
  });

  it('refuses a release with no front matter', () => {
    expect(caught(() => parseRelease('v0.3.0\n')).message).toBe(
      'The release file has no front matter.',
    );
  });
});

describe('agent profiles', () => {
  it('reads a profile', () => {
    expect(parseAgent(fixture('format/agent.md'))).toEqual({
      name: 'claude',
      adapter: 'claude-code',
      model: null,
      runtime: 'local',
      max_parallel: 2,
      permissions: 'guarded',
      body: 'You are a careful senior engineer on this project. Prefer small, tested changes.',
    });
  });

  it('writes it back without changing a byte', () => {
    const golden = fixture('format/agent.md');
    expect(serializeAgent(parseAgent(golden))).toBe(golden);
  });

  it('writes a new agent with every setting visible, so a person can see what to change', () => {
    const text = serializeAgent(defaultAgent('codex', 'codex'));
    expect(text).toBe(
      '---\nname: codex\nadapter: codex\nmodel: null\nruntime: local\nmax_parallel: 1\npermissions: guarded\n---\n',
    );
    expect(parseAgent(text)).toEqual(defaultAgent('codex', 'codex'));
  });

  it('keeps a model name and unknown keys', () => {
    const agent = parseAgent(
      '---\nname: claude\nadapter: claude-code\nmodel: opus\nteam: platform\n---\n',
    );
    expect(agent.model).toBe('opus');
    expect(agent.extra).toEqual({ team: 'platform' });
    expect(serializeAgent(agent)).toContain('permissions: guarded\nteam: platform\n---\n');
  });

  it('refuses a profile that asks for more than Clara allows', () => {
    const error = caught(() =>
      parseAgent('---\nname: claude\nadapter: claude-code\npermissions: root\n---\n'),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.message).toContain('permissions:');
  });
});

describe('playbooks and decisions', () => {
  const DECISION = [
    '---',
    'title: Sign-in tokens are stored hashed',
    'status: accepted',
    'labels: [auth]',
    'tickets: [GEN-4]',
    'files: [src/auth/]',
    'proposed_by: agent:claude',
    'created: 2026-11-18T10:02:11Z',
    'accepted: 2026-11-18T16:40:03Z',
    'accepted_by: sherwin',
    '---',
    '',
    'Only the SHA-256 of a sign-in token is kept, so a copy of the table signs nobody in.',
    '',
  ].join('\n');

  it('reads a decision, and writes it back without changing a byte', () => {
    const note = parseNote(DECISION, 'decision', 'tokens-are-hashed');
    expect(note).toEqual({
      kind: 'decision',
      name: 'tokens-are-hashed',
      title: 'Sign-in tokens are stored hashed',
      status: 'accepted',
      labels: ['auth'],
      tickets: ['GEN-4'],
      files: ['src/auth/'],
      proposed_by: 'agent:claude',
      created: '2026-11-18T10:02:11Z',
      accepted: '2026-11-18T16:40:03Z',
      accepted_by: 'sherwin',
      body: 'Only the SHA-256 of a sign-in token is kept, so a copy of the table signs nobody in.',
    });
    expect(serializeNote(note)).toBe(DECISION);
  });

  it('reads a note a person wrote with no front matter as accepted, titled by its heading', () => {
    const note = parseNote(
      '# Running the migrations\r\n\r\nRun `npm run migrate` first.\r\n',
      'playbook',
      'migrations',
    );
    expect(note).toEqual({
      kind: 'playbook',
      name: 'migrations',
      title: 'Running the migrations',
      status: 'accepted',
      labels: [],
      tickets: [],
      files: [],
      body: '# Running the migrations\n\nRun `npm run migrate` first.',
    });
    expect(parseNote('Run the migrations first.\n', 'playbook', 'run-the_migrations').title).toBe(
      'Run the migrations',
    );
  });

  it('writes a draft with only what it has, and keeps keys it does not know', () => {
    const note = parseNote(
      '---\ntitle: Seed the test database\nstatus: draft\nowner: platform\n---\nRun the seed.\n',
      'playbook',
      'seed',
    );
    expect(note).toMatchObject({ status: 'draft', labels: [], extra: { owner: 'platform' } });
    expect(serializeNote(note)).toBe(
      '---\ntitle: Seed the test database\nstatus: draft\nowner: platform\n---\n\nRun the seed.\n',
    );
  });

  it('refuses a path that reaches outside the repository', () => {
    for (const path of ['../secrets/', '/etc/passwd', 'src/../../x', 'src\\email.ts']) {
      const error = caught(() =>
        parseNote(`---\ntitle: Paths\nfiles: ['${path}']\n---\n`, 'playbook', 'paths'),
      );
      expect(error.code, path).toBe('PARSE_ERROR');
      expect(error.message, path).toContain('files');
    }
  });
});
