import { describe, expect, it } from 'vitest';
import { defaultAgent, defaultConfig } from '../../../library/model/defaults.js';
import {
  AGENT_KEYS,
  agentFrontSchema,
  assigneeSchema,
  CONFIG_KEYS,
  CONFIG_SECTION_KEYS,
  configSchema,
  describeIssues,
  eventSchema,
  jsonSchemas,
  schemaIssues,
  sprintFrontSchema,
  TICKET_KEYS,
  ticketFrontSchema,
  viewSchema,
} from '../../../library/model/schemas.js';
import { FORMAT_VERSION } from '../../../library/version.js';

const minimalTicket = { id: 'GEN-1', title: 'Add sign-in', created: '2026-11-16T18:02:11Z' };

describe('ticket schema', () => {
  it('fills in what a person may leave out', () => {
    expect(ticketFrontSchema.parse(minimalTicket)).toEqual({
      ...minimalTicket,
      type: 'task',
      status: 'backlog',
      priority: 'p2',
      labels: [],
      depends_on: [],
      links: { relates: [], duplicates: [] },
      rank: '',
    });
  });

  it('fills in the half of links that is missing', () => {
    const ticket = ticketFrontSchema.parse({ ...minimalTicket, links: { relates: ['GEN-2'] } });
    expect(ticket.links).toEqual({ relates: ['GEN-2'], duplicates: [] });
  });

  it.each([
    ['id', 'gen-1'],
    ['id', 'GEN-0'],
    ['title', ''],
    ['title', 'two\nlines'],
    ['title', 'x'.repeat(201)],
    ['type', 'docs'],
    ['status', 'doing'],
    ['priority', 'p9'],
    ['points', -1],
    ['points', 1001],
    ['assignee', 'system'],
    ['assignee', 'agent:'],
    ['labels', ['a,b']],
    ['epic', 'S1'],
    ['sprint', 'GEN-1'],
    ['release', 'has space'],
    ['depends_on', ['nope']],
    ['due', '2026-02-30'],
    ['rank', 'UPPER'],
    ['branch', '--force'],
    ['pr', 'not a pr'],
    ['blocked_reason', 'x'.repeat(4001)],
    ['created', '2026-11-16'],
    ['started', 'soon'],
  ])('refuses %s = %j', (field, value) => {
    const result = ticketFrontSchema.safeParse({ ...minimalTicket, [field]: value });
    expect(result.success).toBe(false);
  });

  it('lists its keys in the order they are written', () => {
    expect(TICKET_KEYS.slice(0, 5)).toEqual(['id', 'title', 'type', 'status', 'priority']);
    expect(TICKET_KEYS.slice(-5)).toEqual([
      'created',
      'updated',
      'started',
      'completed',
      'refined',
    ]);
  });
});

describe('assignees', () => {
  it('accepts people and agents, and nothing else', () => {
    expect(assigneeSchema.safeParse('sherwin').success).toBe(true);
    expect(assigneeSchema.safeParse('agent:claude').success).toBe(true);
    expect(assigneeSchema.safeParse('@sherwin').success).toBe(false);
    expect(assigneeSchema.safeParse('two words').success).toBe(false);
    expect(assigneeSchema.safeParse(' sherwin').success).toBe(false);
    expect(assigneeSchema.safeParse('agent:claude ').success).toBe(false);
  });
});

describe('other schemas', () => {
  it('gives a sprint its default status', () => {
    const sprint = sprintFrontSchema.parse({
      id: 'S1',
      name: 'First sprint',
      created: '2026-11-16T18:02:11Z',
    });
    expect(sprint.status).toBe('planned');
  });

  it('gives an agent profile the defaults of a new agent', () => {
    const { body, ...front } = defaultAgent('claude', 'claude-code');
    expect(body).toBe('');
    expect(agentFrontSchema.parse({ name: 'claude', adapter: 'claude-code' })).toEqual(front);
    // Profiles are written in this order. `command` is the one key with no default: only a
    // custom agent has it (D-108).
    expect(AGENT_KEYS).toEqual([...Object.keys(front), 'command']);
  });

  it('refuses an agent profile that asks for too much', () => {
    const base = { name: 'claude', adapter: 'claude-code' };
    expect(agentFrontSchema.safeParse({ ...base, max_parallel: 0 }).success).toBe(false);
    expect(agentFrontSchema.safeParse({ ...base, max_parallel: 33 }).success).toBe(false);
    expect(agentFrontSchema.safeParse({ ...base, permissions: 'root' }).success).toBe(false);
    expect(agentFrontSchema.safeParse({ ...base, name: 'Claude' }).success).toBe(false);
  });

  it('gives a view a board layout', () => {
    expect(viewSchema.parse({ name: 'bugs', query: 'type:bug' })).toEqual({
      name: 'bugs',
      query: 'type:bug',
      layout: 'board',
    });
  });

  it('accepts an event of a kind it has never heard of', () => {
    const event = {
      v: 1,
      id: '01JD3KQ8ZZZZZZZZZZZZZZZZZZ',
      ts: '2026-11-17T09:31:55Z',
      actor: 'agent:claude',
      kind: 'teleported',
    };
    expect(eventSchema.parse(event)).toEqual(event);
    expect(eventSchema.safeParse({ ...event, v: 2 }).success).toBe(false);
    expect(eventSchema.safeParse({ ...event, id: 'short' }).success).toBe(false);
    expect(eventSchema.safeParse({ ...event, actor: '@claude' }).success).toBe(false);
    expect(eventSchema.safeParse({ ...event, actor: 'system' }).success).toBe(true);
  });
});

describe('config schema', () => {
  it('turns the three required settings into a complete config', () => {
    const parsed = configSchema.parse({ version: FORMAT_VERSION, key: 'GEN', name: 'Genesis' });
    expect(parsed).toEqual(defaultConfig('GEN', 'Genesis'));
  });

  it('keeps settings it does not know inside a section', () => {
    const parsed = configSchema.parse({
      version: 1,
      key: 'GEN',
      name: 'Genesis',
      review: { mode: 'gates', future: true },
    });
    expect(parsed.review).toEqual({ mode: 'gates', reviewer: null, future: true });
  });

  it.each([
    ['key', 'gen'],
    ['key', 'G'],
    ['version', 0],
    ['people', ['two words']],
    ['review', { mode: 'vibes' }],
    ['checks', [{ name: 'test' }]],
    ['checks', [{ name: 'test', run: 'npm test', timeout_s: 0 }]],
    ['conductor', { max_parallel: 0 }],
    ['conductor', { base_branch: '-x' }],
    ['routing', [{ when: 'type:bug' }]],
    ['wip_limits', { doing: 3 }],
    ['wip_limits', { in_progress: 0 }],
    ['stale_after_minutes', 0],
    ['git', { auto_commit: 'yes' }],
    ['notify', [{ on: [], webhook: 'env:HOOK' }]],
    ['notify', [{ on: ['blocked'], webhook: 'ftp://example.com' }]],
    ['routines', [{ name: 'triage', every: 'hourly', title: 'Triage' }]],
    ['routines', [{ name: 'triage', every: 'monthly:31', title: 'Triage' }]],
  ])('refuses %s = %j', (field, value) => {
    const result = configSchema.safeParse({
      version: 1,
      key: 'GEN',
      name: 'Genesis',
      [field]: value,
    });
    expect(result.success).toBe(false);
  });

  it('accepts a webhook from the environment or an address', () => {
    const config = configSchema.parse({
      version: 1,
      key: 'GEN',
      name: 'Genesis',
      notify: [
        { on: ['blocked'], webhook: 'env:CLARA_WEBHOOK_URL', format: 'slack' },
        { on: ['in_review'], webhook: 'https://example.com/hook' },
      ],
    });
    expect(config.notify.map((target) => target.format)).toEqual(['slack', 'json']);
  });

  it('knows the write order of every section', () => {
    expect(CONFIG_KEYS.slice(0, 4)).toEqual(['version', 'key', 'name', 'people']);
    expect(CONFIG_SECTION_KEYS.review).toEqual(['mode', 'reviewer', 'merged_pr_approves']);
    expect(CONFIG_SECTION_KEYS.checks).toEqual(['name', 'run', 'timeout_s']);
    expect(CONFIG_SECTION_KEYS.conductor[0]).toBe('max_parallel');
  });
});

describe('reading a failure', () => {
  it('says where and what, one sentence per problem', () => {
    const result = ticketFrontSchema.safeParse({
      ...minimalTicket,
      points: -1,
      labels: ['ok', 'a,b'],
    });
    if (result.success) throw new Error('expected a failure');
    const issues = schemaIssues(result.error);
    expect(issues.map((issue) => issue.path).sort()).toEqual(['labels.1', 'points']);
    expect(describeIssues(issues)).toContain('points: must not be negative');
  });

  it('counts the problems it does not show', () => {
    const issues = [1, 2, 3, 4, 5].map((n) => ({ path: `f${n}`, message: 'is wrong' }));
    expect(describeIssues(issues)).toBe('f1: is wrong; f2: is wrong; f3: is wrong (and 2 more)');
    expect(describeIssues([{ path: '', message: 'must be an object' }])).toBe('must be an object');
  });
});

describe('published JSON Schemas', () => {
  it('describes every file a person edits', () => {
    const schemas = jsonSchemas() as Record<string, { type: string; required?: string[] }>;
    expect(Object.keys(schemas).sort()).toEqual([
      'agent',
      'config',
      'event',
      'note',
      'release',
      'sprint',
      'template',
      'ticket',
      'view',
    ]);
    for (const schema of Object.values(schemas)) expect(schema.type).toBe('object');
    expect(schemas.ticket?.required).toEqual(['id', 'title', 'created']);
    expect(schemas.config?.required).toEqual(['version', 'key', 'name']);
  });

  it('is plain data that survives JSON', () => {
    const schemas = jsonSchemas();
    expect(JSON.parse(JSON.stringify(schemas))).toEqual(schemas);
  });
});
