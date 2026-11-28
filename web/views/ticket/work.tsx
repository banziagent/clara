/**
 * A ticket's work, at the top of its page (D-158, D-159, D-169): the agent, model and effort a
 * chat on it opens with, a button that opens the chat in a terminal on the machine serving the
 * board, the same command to copy, and the chat on it now. Its branch and pull request are in
 * the fields.
 *
 * The command is made here from the ticket's id and the chosen agent, model and effort, as
 * `session.open` makes it; the server makes its own from the same checked values and never
 * runs what the page sends as text. The ticket's model and effort name Claude models, so they
 * are the defaults only for Claude Code.
 */
import { useState } from 'preact/hooks';
import {
  CHAT_AGENT_NAMES,
  CHAT_AGENTS,
  CHAT_EFFORTS,
  type ChatAgent,
} from '../../../library/model/types.js';
import type { Chat } from '../../client/types.js';
import { Button, Time } from '../../components/ui.js';
import { CopyIcon, PlayIcon } from '../../icons.js';
import { tokensIn } from '../../lib/events.js';
import { tokenWord } from '../../lib/format.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import type { Front } from './panel.js';

const MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const;

/** `npx clara start <id>`, with an agent, a model and an effort when chosen. */
export function startCommand(
  id: string,
  model?: string,
  effort?: string,
  agent: ChatAgent = 'claude',
): string {
  return [
    'npx clara start',
    id,
    ...(agent === 'claude' ? [] : ['--agent', agent]),
    ...(model === undefined ? [] : ['--model', model]),
    ...(effort === undefined ? [] : ['--effort', effort]),
  ].join(' ');
}

/** Clara's tools a chat calls most, as what they did. */
const DID: Record<string, string> = {
  clara_block: 'asked a question',
  clara_checkpoint: 'saved its progress',
  clara_complete: 'handed the work in',
  clara_claim: 'took the ticket',
  clara_comment: 'commented',
  clara_update: 'changed the ticket',
};

/**
 * What a chat is doing, in words. Only Claude Code's hooks say when a chat works or waits, so
 * a chat on another agent is only open or ended.
 */
export function chatWords(chat: Pick<Chat, 'state' | 'last' | 'agent'>): string {
  const doing =
    chat.state === 'ended'
      ? 'The chat ended'
      : chat.agent !== undefined && chat.agent !== 'claude'
        ? `${CHAT_AGENT_NAMES[chat.agent]} has a chat open in a terminal`
        : chat.state === 'waiting'
          ? 'Claude is waiting for you in its terminal'
          : 'Claude is working';
  if (chat.last === undefined) return doing;
  return `${doing}. It last ${DID[chat.last] ?? `called ${chat.last}`}`;
}

/** The agent, model and effort a chat runs on, as one short phrase. */
export function chatModel(chat: Pick<Chat, 'agent' | 'model' | 'effort'>): string {
  const on = [
    ...(chat.agent === undefined || chat.agent === 'claude' ? [] : [CHAT_AGENT_NAMES[chat.agent]]),
    ...(chat.model === undefined ? [] : [chat.model]),
  ].join(' ');
  return chat.effort === undefined ? on : `${on}, ${chat.effort}`;
}

interface Opened {
  id: string;
  command: string;
  opened: boolean;
  note?: string;
}

async function copy(clara: Clara, command: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(command);
    clara.store.notify({ tone: 'info', message: 'Copied the command. Run it in the project.' });
  } catch {
    clara.store.notify({
      tone: 'error',
      message: 'The browser did not let the page copy.',
      hint: 'Select the command and copy it yourself.',
    });
  }
}

/**
 * Asks the machine serving the board to open a terminal: a chat on the ticket, or with
 * `refine`, \`clara refine\` for it. A board that cannot says the command to run instead.
 */
export async function openInTerminal(
  clara: Clara,
  input: Record<string, string | boolean>,
): Promise<void> {
  const answer = await clara.store.read<Opened>('session.open', input);
  if (isRefusal(answer)) {
    clara.store.notify({
      tone: 'error',
      message: answer.message,
      ...(answer.hint !== undefined && { hint: answer.hint }),
    });
    return;
  }
  clara.store.notify(
    answer.opened
      ? { tone: 'info', message: answer.note ?? `Opened a chat on ${answer.id}.` }
      : {
          tone: 'info',
          message: answer.note ?? 'Run the command in the project.',
          hint: answer.command,
        },
  );
  clara.store.refreshChats();
}

export function Work({ front }: { front: Front }) {
  const clara = useClara();
  const { store } = clara;
  const [agent, setAgent] = useState<ChatAgent>('claude');
  const [model, setModel] = useState(front.model ?? '');
  const [effort, setEffort] = useState<string>(front.effort ?? '');
  const [opening, setOpening] = useState(false);
  if (front.type === 'epic' || front.status === 'done') return null;
  const runs = store.runs.value;
  // Only `clara serve` keeps runs, and only it can open a terminal here.
  const served = canChange(clara) && runs !== undefined && !isRefusal(runs);
  const chat = store.chatOn.value.get(front.id);
  const chosenModel = model === '' ? undefined : model;
  const chosenEffort = effort === '' ? undefined : effort;
  const command = startCommand(front.id, chosenModel, chosenEffort, agent);
  const claude = agent === 'claude';
  const models: string[] = [...MODELS];
  if (front.model !== undefined && !models.includes(front.model)) models.push(front.model);
  const efforts = CHAT_EFFORTS[agent];
  const field = (name: string) => `${front.id}-work-${name}`;
  const choose = (next: ChatAgent) => {
    setAgent(next);
    // Another agent names its own models; Claude Code goes back to the ticket's.
    setModel(next === 'claude' ? (front.model ?? '') : '');
    setEffort(next === 'claude' ? (front.effort ?? '') : '');
  };
  return (
    <section class="work" aria-labelledby={field('title')}>
      <h3 class="work-title" id={field('title')}>
        Work
      </h3>
      {chat === undefined ? (
        <div class="work-start">
          <label class="work-pick" for={field('agent')}>
            <span>Agent</span>
            <select
              id={field('agent')}
              class="work-select"
              value={agent}
              onChange={(event) => choose((event.target as HTMLSelectElement).value as ChatAgent)}
            >
              {CHAT_AGENTS.map((name) => (
                <option key={name} value={name}>
                  {CHAT_AGENT_NAMES[name]}
                </option>
              ))}
            </select>
          </label>
          <label class="work-pick" for={field('model')}>
            <span>Model</span>
            {claude ? (
              <select
                id={field('model')}
                class="work-select"
                value={model}
                onChange={(event) => setModel((event.target as HTMLSelectElement).value)}
              >
                <option value="">Default</option>
                {models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={field('model')}
                class="work-select"
                value={model}
                placeholder="Default"
                spellcheck={false}
                autocomplete="off"
                maxLength={80}
                onInput={(event) => setModel((event.target as HTMLInputElement).value.trim())}
              />
            )}
          </label>
          {efforts.length === 0 ? null : (
            <label class="work-pick" for={field('effort')}>
              <span>Effort</span>
              <select
                id={field('effort')}
                class="work-select"
                value={effort}
                onChange={(event) => setEffort((event.target as HTMLSelectElement).value)}
              >
                <option value="">Default</option>
                {efforts.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {served ? (
            <Button
              kind="primary"
              size="sm"
              icon={<PlayIcon size={14} />}
              disabled={opening}
              onClick={async () => {
                setOpening(true);
                try {
                  await openInTerminal(clara, {
                    id: front.id,
                    ...(!claude && { agent }),
                    ...(chosenModel !== undefined && { model: chosenModel }),
                    ...(chosenEffort !== undefined && { effort: chosenEffort }),
                  });
                } finally {
                  setOpening(false);
                }
              }}
            >
              Start in terminal
            </Button>
          ) : null}
        </div>
      ) : (
        <p class={`work-chat work-chat-${chat.state}`} role="status">
          <span class="work-dot" aria-hidden="true" />
          <span>{chatWords(chat)}.</span>
          <span class="work-when">
            Started <Time iso={chat.started} now={store.clock.value} />
          </span>
          {chat.model === undefined && chat.agent === undefined ? null : (
            <span class="work-when">{chatModel(chat)}</span>
          )}
          {tokensIn(chat.tokens) === 0 ? null : (
            <span class="work-when">
              {tokenWord(tokensIn(chat.tokens))} {chat.state === 'ended' ? 'used' : 'so far'}
            </span>
          )}
        </p>
      )}
      <div class="work-command">
        <code class="work-line">{command}</code>
        <Button
          size="sm"
          kind="quiet"
          icon={<CopyIcon size={14} />}
          aria-label="Copy the command"
          title="Copy the command"
          onClick={() => void copy(clara, command)}
        />
      </div>
    </section>
  );
}
