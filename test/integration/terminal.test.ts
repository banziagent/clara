/**
 * Opening a chat from the board (D-159): `session.open` gives the command to run, and through
 * `clara serve` on macOS has Terminal run this machine's own `clara start`. The spawner is a
 * fake, so no test opens a terminal. Nothing a ticket says, and nothing the page sends but a
 * checked id, model and effort, reaches the command.
 */
import { describe, expect, it } from 'vitest';
import { type Spawner, shellQuote, terminalOpener } from '../../library/conductor/terminal.js';
import { isClaraError } from '../../library/errors.js';
import { sessionOpen } from '../../library/ops/chats.js';
import { execute } from '../../library/ops/engine.js';
import { ticketUpdate } from '../../library/ops/tickets.js';
import { BY, landingRepo } from '../helpers/landing.js';
import { testServer } from '../helpers/server.js';

const SELF = { command: '/usr/local/bin/node', args: ['/opt/clara/dist/cli/main.js'] };

function recorder(code = 0) {
  const calls: { command: string; args: readonly string[] }[] = [];
  const spawn: Spawner = async (command, args) => {
    calls.push({ command, args });
    return code;
  };
  return { calls, spawn };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (isClaraError(error)) return error.code;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('session.open', () => {
  it("gives the command to run, with the model and effort asked for or the ticket's own", async () => {
    const r = await landingRepo();
    const plain = await execute(sessionOpen, r.session, BY, { id: 'app-1' });
    expect(plain.value).toEqual({
      id: 'APP-1',
      agent: 'claude',
      command: 'npx clara start APP-1',
      opened: false,
      note: expect.stringContaining('Run the command in the project'),
    });
    expect(plain.changed).toBe(false);

    await execute(ticketUpdate, r.session, BY, { id: 'APP-1', model: 'sonnet', effort: 'xhigh' });
    expect((await execute(sessionOpen, r.session, BY, { id: 'APP-1' })).value).toMatchObject({
      model: 'sonnet',
      effort: 'xhigh',
      command: 'npx clara start APP-1 --model sonnet --effort xhigh',
    });
    expect(
      (await execute(sessionOpen, r.session, BY, { id: 'APP-1', model: 'haiku', effort: 'low' }))
        .value.command,
    ).toBe('npx clara start APP-1 --model haiku --effort low');
  });

  it('opens another agent on its own default model, and refuses an effort it does not take (D-169)', async () => {
    const r = await landingRepo();
    await execute(ticketUpdate, r.session, BY, { id: 'APP-1', model: 'sonnet', effort: 'xhigh' });
    // The ticket's model and effort name Claude models, so Codex does not get them.
    expect(
      (await execute(sessionOpen, r.session, BY, { id: 'APP-1', agent: 'codex' })).value,
    ).toEqual({
      id: 'APP-1',
      agent: 'codex',
      command: 'npx clara start APP-1 --agent codex',
      opened: false,
      note: expect.any(String),
    });
    expect(
      (
        await execute(sessionOpen, r.session, BY, {
          id: 'APP-1',
          agent: 'copilot',
          model: 'gpt-5',
          effort: 'max',
        })
      ).value.command,
    ).toBe('npx clara start APP-1 --agent copilot --model gpt-5 --effort max');
    for (const input of [
      { id: 'APP-1', agent: 'gemini', effort: 'high' },
      { id: 'APP-1', agent: 'codex', effort: 'max' },
      { id: 'APP-1', agent: 'codex', model: 'gpt 5' },
      { id: 'APP-1', agent: 'codex', model: '--yolo' },
      { id: 'APP-1', agent: 'claude', model: 'gpt-5' },
      { id: 'APP-1', agent: 'opencode' },
      { id: 'APP-1', agent: 'codex; rm -rf ~' },
    ]) {
      expect(await refusal(execute(sessionOpen, r.session, BY, input)), JSON.stringify(input)).toBe(
        'INVALID_INPUT',
      );
    }
  });

  it('is for a person, about a ticket that is not done, with a model and effort it knows', async () => {
    const r = await landingRepo();
    expect(
      await refusal(execute(sessionOpen, r.session, 'agent:claude', { id: 'APP-1' })),
    ).not.toBe('');
    expect(await refusal(execute(sessionOpen, r.session, BY, { id: 'APP-404' }))).toBe('NOT_FOUND');
    for (const input of [
      { id: 'APP-1', model: 'sonnet; rm -rf ~' },
      { id: 'APP-1', model: '$(touch /tmp/x)' },
      { id: 'APP-1', effort: 'ultra' },
      { id: 'APP-1 && echo', model: 'sonnet' },
      { id: 'APP-1', extra: '--dangerously-skip-permissions' },
    ]) {
      expect(
        await refusal(execute(sessionOpen, r.session, BY, input)),
        JSON.stringify(input),
      ).toMatch(/INVALID_INPUT|INVALID_ID|NOT_FOUND/);
    }
    await r.approve();
    expect(await refusal(execute(sessionOpen, r.session, BY, { id: 'APP-1' }))).toBe(
      'CLAIM_STATUS',
    );
  });
});

describe('opening a chat in a terminal', () => {
  it("has Terminal run this machine's clara start in the project, as arguments to osascript", async () => {
    const r = await landingRepo();
    const fake = recorder();
    const open = terminalOpener({
      root: r.root,
      self: SELF,
      platform: 'darwin',
      spawn: fake.spawn,
    });
    const result = await open(
      { session: r.session, actor: BY },
      { id: 'APP-1', model: 'opus', effort: 'max' },
    );
    expect(result.value).toMatchObject({
      id: 'APP-1',
      opened: true,
      note: expect.stringContaining('Terminal'),
    });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0];
    expect(call?.command).toBe('osascript');
    const args = call?.args ?? [];
    // The script is fixed: the project and the command come after it, as arguments.
    expect(args.slice(-2)).toEqual([
      r.root,
      '/usr/local/bin/node /opt/clara/dist/cli/main.js start APP-1 --model opus --effort max',
    ]);

    const codex = await open(
      { session: r.session, actor: BY },
      { id: 'APP-1', agent: 'codex', effort: 'xhigh' },
    );
    expect(codex.value).toMatchObject({ agent: 'codex', opened: true });
    expect(fake.calls[1]?.args.at(-1)).toBe(
      '/usr/local/bin/node /opt/clara/dist/cli/main.js start APP-1 --agent codex --effort xhigh',
    );
    const script = args.slice(0, -2).filter((_, at) => at % 2 === 1);
    expect(
      args
        .slice(0, -2)
        .filter((_, at) => at % 2 === 0)
        .every((flag) => flag === '-e'),
    ).toBe(true);
    expect(script.join('\n')).toContain('tell application "Terminal"');
    expect(script.join('\n')).not.toContain(r.root);
    expect(script.join('\n')).not.toContain('APP-1');
  });

  it('keeps the CLARA_HOME serve runs with, which a new terminal would not inherit', async () => {
    const r = await landingRepo();
    const fake = recorder();
    const open = terminalOpener({
      root: r.root,
      self: SELF,
      home: "/tmp/a home's/clara",
      platform: 'darwin',
      spawn: fake.spawn,
    });
    await open({ session: r.session, actor: BY }, { id: 'APP-1' });
    expect(fake.calls[0]?.args.at(-1)).toBe(
      "CLARA_HOME='/tmp/a home'\\''s/clara' /usr/local/bin/node /opt/clara/dist/cli/main.js start APP-1",
    );
  });

  it('opens iTerm when serve runs in iTerm', async () => {
    const r = await landingRepo();
    const fake = recorder();
    const open = terminalOpener({
      root: r.root,
      self: SELF,
      platform: 'darwin',
      terminal: 'iTerm.app',
      spawn: fake.spawn,
    });
    const result = await open({ session: r.session, actor: BY }, { id: 'APP-1' });
    expect(result.value.note).toContain('iTerm');
    expect(fake.calls[0]?.args.join('\n')).toContain('tell application "iTerm"');
  });

  it('opens nothing off macOS, or for a refused ask, and says so when the terminal fails', async () => {
    const r = await landingRepo();
    const fake = recorder();
    const linux = terminalOpener({
      root: r.root,
      self: SELF,
      platform: 'linux',
      spawn: fake.spawn,
    });
    expect((await linux({ session: r.session, actor: BY }, { id: 'APP-1' })).value).toMatchObject({
      opened: false,
      command: 'npx clara start APP-1',
      note: expect.stringContaining('macOS'),
    });
    const mac = terminalOpener({ root: r.root, self: SELF, platform: 'darwin', spawn: fake.spawn });
    expect(
      await refusal(mac({ session: r.session, actor: BY }, { id: 'APP-1', model: '`reboot`' })),
    ).toBe('INVALID_INPUT');
    expect(
      await refusal(mac({ session: r.session, actor: 'agent:claude' }, { id: 'APP-1' })),
    ).not.toBe('');
    expect(fake.calls).toEqual([]);

    const broken = recorder(1);
    const failing = terminalOpener({
      root: r.root,
      self: SELF,
      platform: 'darwin',
      spawn: broken.spawn,
    });
    expect((await failing({ session: r.session, actor: BY }, { id: 'APP-1' })).value).toMatchObject(
      {
        opened: false,
        note: expect.stringContaining('could not be opened'),
      },
    );
  });

  it('quotes every word of the shell line that is not plain', () => {
    expect(shellQuote('/usr/bin/node')).toBe('/usr/bin/node');
    expect(shellQuote('/Users/a b/clara')).toBe("'/Users/a b/clara'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote('$(x)')).toBe("'$(x)'");
  });

  it('is what clara serve answers for session.open, and only a person may ask', async () => {
    const r = await landingRepo();
    const fake = recorder();
    const openChat = terminalOpener({
      root: r.root,
      self: SELF,
      platform: 'darwin',
      spawn: fake.spawn,
    });
    const { status, body } = await testServer(r, { openChat }).op('session.open', { id: 'APP-1' });
    expect(status).toBe(200);
    expect(body.value).toMatchObject({ id: 'APP-1', opened: true });
    expect(body.changed).toBe(false);
    expect(fake.calls).toHaveLength(1);

    // Without an opener, as on the hosted board, the answer is the command alone.
    const plain = await testServer(r).op('session.open', { id: 'APP-1' });
    expect(plain.body.value).toMatchObject({ opened: false, command: 'npx clara start APP-1' });

    const agent = await testServer(r, { actor: 'agent:claude', openChat }).op('session.open', {
      id: 'APP-1',
    });
    expect(agent.status).toBeGreaterThanOrEqual(400);
    expect(fake.calls).toHaveLength(1);
  });
});
