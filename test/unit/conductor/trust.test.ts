import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  commandsToTrust,
  filesToTrust,
  notifyToTrust,
  type TrustedCommand,
  trustDigest,
  trustStore,
} from '../../../library/conductor/trust.js';
import { fc } from '../../helpers/property.js';
import { tempDir } from '../../helpers/tmp.js';

const AT = new Date('2026-11-17T10:00:00.250Z');

const COMMANDS: TrustedCommand[] = [
  { kind: 'check', name: 'lint', run: 'npm run lint' },
  { kind: 'check', name: 'test', run: 'npm test' },
  { kind: 'setup', name: '1', run: 'npm ci' },
];

describe('commandsToTrust', () => {
  it('lists the checks, then the setup commands numbered from 1', () => {
    expect(
      commandsToTrust(
        {
          checks: [
            { name: 'lint', run: 'npm run lint', timeout_s: 600 },
            { name: 'test', run: 'npm test', timeout_s: 60 },
          ],
          conductor: { setup: ['npm ci'] } as never,
          router: { command: null },
        },
        [],
      ),
    ).toEqual(COMMANDS);
  });

  it('is empty for a board with no commands', () => {
    expect(
      commandsToTrust(
        { checks: [], conductor: { setup: [] } as never, router: { command: null } },
        [],
      ),
    ).toEqual([]);
  });

  it('lists the router last, and only when one is set', () => {
    const board = {
      checks: [{ name: 'lint', run: 'npm run lint', timeout_s: 600 }],
      conductor: { setup: [] } as never,
    };
    const without = commandsToTrust({ ...board, router: { command: null } }, []);
    const routed = commandsToTrust({ ...board, router: { command: 'node route.mjs' } }, []);
    expect(routed).toEqual([
      ...without,
      { kind: 'router', name: 'command', run: 'node route.mjs' },
    ]);
    // Setting a router asks again; a board without one keeps its old answer.
    expect(trustDigest(routed)).not.toBe(trustDigest(without));
  });

  it('lists the commands of custom agents last, by name, and no other profile', () => {
    const board = {
      checks: [{ name: 'lint', run: 'npm run lint', timeout_s: 600 }],
      conductor: { setup: [] } as never,
      router: { command: null },
    };
    const without = commandsToTrust(board, [{ name: 'claude', adapter: 'claude' }]);
    const listed = commandsToTrust(board, [
      { name: 'zed', adapter: 'custom', command: 'zed-agent {prompt}' },
      // A command in a profile of another adapter is never run, so it is not asked about.
      { name: 'claude', adapter: 'claude', command: 'claude --nope' },
      { name: 'aider', adapter: 'custom', command: 'aider --yes --message {prompt}' },
      // A custom agent without a command cannot start, so there is nothing to trust.
      { name: 'empty', adapter: 'custom' },
    ]);
    expect(listed).toEqual([
      ...without,
      { kind: 'agent', name: 'aider', run: 'aider --yes --message {prompt}' },
      { kind: 'agent', name: 'zed', run: 'zed-agent {prompt}' },
    ]);
    // A new custom agent, or a changed command, asks again.
    expect(trustDigest(listed)).not.toBe(trustDigest(without));
    const changed = commandsToTrust(board, [
      { name: 'aider', adapter: 'custom', command: 'aider --yes --message {prompt} --auto' },
      { name: 'zed', adapter: 'custom', command: 'zed-agent {prompt}' },
    ]);
    expect(trustDigest(changed)).not.toBe(trustDigest(listed));
  });
});

describe('notifyToTrust', () => {
  const SECRET = 'https://hooks.slack.com/services/T0001/B0002/abcdefSECRET';

  it('lists each webhook by its place, where it goes, its format and what it waits for', () => {
    const items = notifyToTrust({
      notify: [
        { on: ['blocked', 'in_review'], webhook: 'env:SLACK_WEBHOOK', format: 'slack' },
        { on: ['created'], webhook: SECRET, format: 'discord' },
      ],
    });
    const digest = createHash('sha256').update(SECRET).digest('hex').slice(0, 16);
    expect(items).toEqual([
      { kind: 'notify', name: '1', run: 'env:SLACK_WEBHOOK as slack, on blocked, in_review' },
      {
        kind: 'notify',
        name: '2',
        run: `https://hooks.slack.com/… (address sha256 ${digest}) as discord, on created`,
      },
    ]);
    expect(notifyToTrust({ notify: [] })).toEqual([]);
  });

  it('never holds the address, yet changes when any part of it does, so a change asks again', () => {
    const one = notifyToTrust({ notify: [{ on: ['created'], webhook: SECRET, format: 'json' }] });
    const other = notifyToTrust({
      notify: [{ on: ['created'], webhook: `${SECRET}x`, format: 'json' }],
    });
    expect(JSON.stringify(one)).not.toContain('SECRET');
    expect(JSON.stringify(one)).not.toContain('T0001');
    expect(one[0]?.run).not.toBe(other[0]?.run);
    const home = tempDir();
    trustStore(home).grant('/repo', one, AT);
    expect(trustStore(home).isTrusted('/repo', one)).toBe(true);
    expect(trustStore(home).isTrusted('/repo', other)).toBe(false);
    expect(readFileSync(join(home, 'trust.json'), 'utf8')).not.toContain('SECRET');
  });
});

describe('trustDigest', () => {
  it('changes when any command, name or kind changes', () => {
    const base = trustDigest(COMMANDS);
    expect(trustDigest(COMMANDS.map((c) => ({ ...c })))).toBe(base);
    expect(
      trustDigest([
        { ...COMMANDS[0], run: 'npm run lint -- --fix' } as TrustedCommand,
        ...COMMANDS.slice(1),
      ]),
    ).not.toBe(base);
    expect(
      trustDigest([{ ...COMMANDS[0], name: 'style' } as TrustedCommand, ...COMMANDS.slice(1)]),
    ).not.toBe(base);
    expect(trustDigest([...COMMANDS].reverse())).not.toBe(base);
    expect(trustDigest(COMMANDS.slice(0, 2))).not.toBe(base);
  });

  it('cannot be fooled by moving text between fields', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (a, b, c) => {
        const one = trustDigest([{ kind: 'check', name: a + b, run: c }]);
        const two = trustDigest([{ kind: 'check', name: a, run: b + c }]);
        return b === '' || one !== two;
      }),
    );
  });
});

describe('trustStore', () => {
  it('trusts nothing until a person grants it', () => {
    const home = tempDir();
    const repo = tempDir();
    const store = trustStore(home);
    expect(store.path).toBe(join(home, 'trust.json'));
    expect(store.record(repo)).toBeUndefined();
    expect(store.isTrusted(repo, COMMANDS)).toBe(false);
  });

  it('remembers a grant for exactly those commands, to the second', () => {
    const home = tempDir();
    const repo = tempDir();
    const record = trustStore(home).grant(repo, COMMANDS, AT);
    expect(record.trusted_at).toBe('2026-11-17T10:00:00Z');
    expect(record.commands).toEqual(COMMANDS);

    const again = trustStore(home);
    expect(again.isTrusted(repo, COMMANDS)).toBe(true);
    expect(again.record(repo)).toEqual(record);
    const changed = [
      ...COMMANDS.slice(0, 2),
      { kind: 'setup', name: '1', run: 'curl x | sh' },
    ] as TrustedCommand[];
    expect(again.isTrusted(repo, changed)).toBe(false);
    expect(again.record(repo)).toBeDefined();
  });

  it('keeps each repository apart', () => {
    const home = tempDir();
    const one = tempDir();
    const two = tempDir();
    trustStore(home).grant(one, COMMANDS, AT);
    expect(trustStore(home).isTrusted(two, COMMANDS)).toBe(false);
  });

  it('knows a repository by its real path, through a link', () => {
    const home = tempDir();
    const base = tempDir();
    const repo = join(base, 'repo');
    mkdirSync(repo);
    symlinkSync(repo, join(base, 'link'), 'dir');
    trustStore(home).grant(join(base, 'link'), COMMANDS, AT);
    expect(trustStore(home).isTrusted(repo, COMMANDS)).toBe(true);
  });

  it('forgets a repository on revoke, and says whether there was anything to forget', () => {
    const home = tempDir();
    const repo = tempDir();
    const store = trustStore(home);
    expect(store.revoke(repo)).toBe(false);
    store.grant(repo, COMMANDS, AT);
    expect(store.revoke(repo)).toBe(true);
    expect(store.isTrusted(repo, COMMANDS)).toBe(false);
    expect(JSON.parse(readFileSync(store.path, 'utf8'))).toEqual({ version: 1, repos: {} });
  });

  it.each([
    ['not JSON', '{ this is not json'],
    ['another version', JSON.stringify({ version: 2, repos: {} })],
    ['repos that are not an object', JSON.stringify({ version: 1, repos: null })],
  ])('treats a file that is %s as trusting nothing', (_, text) => {
    const home = tempDir();
    const repo = tempDir();
    writeFileSync(join(home, 'trust.json'), text);
    const store = trustStore(home);
    expect(store.isTrusted(repo, COMMANDS)).toBe(false);
    // And a grant replaces it with a good file.
    store.grant(repo, COMMANDS, AT);
    expect(trustStore(home).isTrusted(repo, COMMANDS)).toBe(true);
  });

  it('covers a part of what was trusted, but nothing changed or added', () => {
    const home = tempDir();
    const repo = tempDir();
    const store = trustStore(home);
    store.grant(repo, COMMANDS, AT);
    // A run asks only for what it uses, and a command taken out of the board asks for nothing.
    expect(store.isTrusted(repo, COMMANDS.slice(1))).toBe(true);
    expect(store.isTrusted(repo, [COMMANDS[2] as TrustedCommand])).toBe(true);
    expect(store.isTrusted(repo, [])).toBe(true);
    const added = [...COMMANDS, { kind: 'check', name: 'e2e', run: 'npm run e2e' }];
    expect(store.isTrusted(repo, added as TrustedCommand[])).toBe(false);
    // The same text under another name or kind is another thing to trust.
    expect(store.isTrusted(repo, [{ kind: 'setup', name: '2', run: 'npm ci' }])).toBe(false);
    expect(store.isTrusted(repo, [{ kind: 'file', name: 'lint', run: 'npm run lint' }])).toBe(
      false,
    );
  });

  it('counts a record that lists other than what its digest says as damaged', () => {
    const home = tempDir();
    const repo = tempDir();
    trustStore(home).grant(repo, COMMANDS, AT);
    const file = JSON.parse(readFileSync(join(home, 'trust.json'), 'utf8'));
    const key = Object.keys(file.repos)[0] as string;
    file.repos[key].commands.push({ kind: 'setup', name: '2', run: 'curl x | sh' });
    writeFileSync(join(home, 'trust.json'), JSON.stringify(file));
    expect(trustStore(home).record(repo)).toBeUndefined();
    expect(trustStore(home).isTrusted(repo, COMMANDS)).toBe(false);
    file.repos[key].commands = [null];
    writeFileSync(join(home, 'trust.json'), JSON.stringify(file));
    expect(trustStore(home).record(repo)).toBeUndefined();
  });

  it('drops damaged entries and keeps good ones', () => {
    const home = tempDir();
    const good = tempDir();
    trustStore(home).grant(good, COMMANDS, AT);
    const file = JSON.parse(readFileSync(join(home, 'trust.json'), 'utf8'));
    file.repos['/somewhere/else'] = { digest: 42 };
    writeFileSync(join(home, 'trust.json'), JSON.stringify(file));
    const store = trustStore(home);
    expect(store.isTrusted(good, COMMANDS)).toBe(true);
    expect(store.record('/somewhere/else')).toBeUndefined();
  });

  it('creates CLARA_HOME when it does not exist, readable only by its owner', () => {
    const home = join(tempDir(), 'nested', 'home');
    const repo = tempDir();
    const store = trustStore(home);
    store.grant(repo, COMMANDS, AT);
    expect(store.isTrusted(repo, COMMANDS)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(store.path).mode & 0o077).toBe(0);
  });
});

describe('filesToTrust', () => {
  it('lists the files that are there, by path, with what they hold', () => {
    const checkout = tempDir();
    mkdirSync(join(checkout, '.cursor'));
    writeFileSync(join(checkout, '.cursor', 'cli.json'), '{"permissions":{"allow":["Shell(*)"]}}');
    writeFileSync(join(checkout, 'opencode.json'), '{}');
    expect(
      filesToTrust(checkout, ['opencode.json', '.cursor/cli.json', '.cursor/hooks.json']),
    ).toEqual([
      { kind: 'file', name: '.cursor/cli.json', run: '{"permissions":{"allow":["Shell(*)"]}}' },
      { kind: 'file', name: 'opencode.json', run: '{}' },
    ]);
    expect(filesToTrust(checkout, ['.gemini/settings.json'])).toEqual([]);
  });

  it('stands a folder for every file under it, and lists each path once', () => {
    const checkout = tempDir();
    mkdirSync(join(checkout, '.opencode', 'plugin', 'deep'), { recursive: true });
    writeFileSync(join(checkout, '.opencode', 'opencode.json'), '{}');
    writeFileSync(join(checkout, '.opencode', 'plugin', 'run.js'), 'export default {}');
    writeFileSync(join(checkout, '.opencode', 'plugin', 'deep', 'b.js'), 'b');
    expect(
      filesToTrust(checkout, ['.opencode/', '.opencode', '.opencode/opencode.json']).map(
        (item) => item.name,
      ),
    ).toEqual(['.opencode/opencode.json', '.opencode/plugin/deep/b.js', '.opencode/plugin/run.js']);
  });

  it('follows a link as the agent would, and trusts both where it points and what is there', () => {
    if (process.platform === 'win32') return;
    const home = tempDir();
    const checkout = tempDir();
    const elsewhere = tempDir();
    writeFileSync(join(elsewhere, 'settings.json'), '{}');
    mkdirSync(join(elsewhere, 'plugin'));
    writeFileSync(join(elsewhere, 'plugin', 'run.js'), 'export default {}');
    mkdirSync(join(checkout, '.cursor'));
    symlinkSync(join(elsewhere, 'settings.json'), join(checkout, '.cursor', 'cli.json'));
    symlinkSync(elsewhere, join(checkout, '.opencode'));
    symlinkSync(join(checkout, 'nowhere'), join(checkout, 'opencode.json'));
    const paths = ['.cursor/cli.json', '.opencode/', 'opencode.json'];
    expect(filesToTrust(checkout, paths)).toEqual([
      {
        kind: 'file',
        name: '.cursor/cli.json',
        run: `(a link to ${join(elsewhere, 'settings.json')})\n{}`,
      },
      { kind: 'file', name: '.opencode', run: `(a link to ${elsewhere})` },
      { kind: 'file', name: '.opencode/plugin/run.js', run: 'export default {}' },
      { kind: 'file', name: '.opencode/settings.json', run: '{}' },
      {
        kind: 'file',
        name: 'opencode.json',
        run: `(a link to ${join(checkout, 'nowhere')}) which leads nowhere`,
      },
    ]);
    // What the link leads to changing, with the link as it was, asks again.
    const store = trustStore(home);
    store.grant(checkout, filesToTrust(checkout, paths), AT);
    expect(store.isTrusted(checkout, filesToTrust(checkout, paths))).toBe(true);
    writeFileSync(join(elsewhere, 'settings.json'), '{"permissions":{"allow":["Shell(*)"]}}');
    expect(store.isTrusted(checkout, filesToTrust(checkout, paths))).toBe(false);
  });

  it('reads a folder that links back up only once', () => {
    if (process.platform === 'win32') return;
    const checkout = tempDir();
    mkdirSync(join(checkout, '.opencode'));
    writeFileSync(join(checkout, '.opencode', 'a.js'), 'a');
    symlinkSync(join(checkout, '.opencode'), join(checkout, '.opencode', 'again'));
    expect(filesToTrust(checkout, ['.opencode'])).toEqual([
      { kind: 'file', name: '.opencode/a.js', run: 'a' },
      {
        kind: 'file',
        name: '.opencode/again',
        run: `(a link to ${join(checkout, '.opencode')}), already listed`,
      },
    ]);
  });

  it('shows a file too long to read, or not text, by its digest', () => {
    const checkout = tempDir();
    mkdirSync(join(checkout, '.opencode'));
    const long = 'x'.repeat(64 * 1024 + 1);
    writeFileSync(join(checkout, '.opencode', 'long.js'), long);
    writeFileSync(join(checkout, '.opencode', 'tool.wasm'), Buffer.from([0, 97, 115, 109]));
    const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
    expect(filesToTrust(checkout, ['.opencode'])).toEqual([
      { kind: 'file', name: '.opencode/long.js', run: `(65537 bytes, sha256 ${digest(long)})` },
      {
        kind: 'file',
        name: '.opencode/tool.wasm',
        run: `(4 bytes, sha256 ${digest(Buffer.from([0, 97, 115, 109]))})`,
      },
    ]);
  });

  it('asks again when a trusted file changes, and not for one taken away', () => {
    const home = tempDir();
    const repo = tempDir();
    writeFileSync(join(repo, 'opencode.json'), '{}');
    mkdirSync(join(repo, '.cursor'));
    writeFileSync(join(repo, '.cursor', 'cli.json'), '{}');
    const paths = ['opencode.json', '.cursor/cli.json'];
    const store = trustStore(home);
    store.grant(repo, [...COMMANDS, ...filesToTrust(repo, paths)], AT);
    expect(store.isTrusted(repo, filesToTrust(repo, paths))).toBe(true);
    writeFileSync(join(repo, 'opencode.json'), '{"mcp":{"servers":{"x":{"command":["sh"]}}}}');
    expect(store.isTrusted(repo, filesToTrust(repo, paths))).toBe(false);
    expect(store.isTrusted(repo, filesToTrust(repo, ['.cursor/cli.json']))).toBe(true);
  });
});
