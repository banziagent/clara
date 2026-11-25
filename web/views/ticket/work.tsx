/**
 * A ticket's work, at the top of its page (D-158, D-159): the model and effort a chat on it
 * opens with, a button that opens the chat in a terminal on the machine serving the board, the
 * same command to copy, and the chat on it now. Its branch and pull request are in the fields.
 *
 * The command is made here from the ticket's id and the chosen model and effort, as
 * `session.open` makes it; the server makes its own from the same checked values and never
 * runs what the page sends as text.
 */
import { useState } from 'preact/hooks';
import type { Chat } from '../../client/types.js';
import { Button, Time } from '../../components/ui.js';
import { CopyIcon, PlayIcon } from '../../icons.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import type { Front } from './panel.js';

const MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** `npx clara start <id>`, with a model and an effort when chosen. */
export function startCommand(id: string, model?: string, effort?: string): string {
  return [
    'npx clara start',
    id,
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

/** What a chat is doing, in words. */
export function chatWords(chat: Pick<Chat, 'state' | 'last'>): string {
  const doing =
    chat.state === 'waiting'
      ? 'Claude is waiting for you in its terminal'
      : chat.state === 'working'
        ? 'Claude is working'
        : 'The chat ended';
  if (chat.last === undefined) return doing;
  return `${doing}. It last ${DID[chat.last] ?? `called ${chat.last}`}`;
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

async function open(clara: Clara, input: Record<string, string>): Promise<void> {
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
  const command = startCommand(front.id, chosenModel, chosenEffort);
  const models: string[] = [...MODELS];
  if (front.model !== undefined && !models.includes(front.model)) models.push(front.model);
  const field = (name: string) => `${front.id}-work-${name}`;
  return (
    <section class="work" aria-labelledby={field('title')}>
      <h3 class="work-title" id={field('title')}>
        Work
      </h3>
      {chat === undefined ? (
        <div class="work-start">
          <label class="work-pick" for={field('model')}>
            <span>Model</span>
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
          </label>
          <label class="work-pick" for={field('effort')}>
            <span>Effort</span>
            <select
              id={field('effort')}
              class="work-select"
              value={effort}
              onChange={(event) => setEffort((event.target as HTMLSelectElement).value)}
            >
              <option value="">Default</option>
              {EFFORTS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {served ? (
            <Button
              kind="primary"
              size="sm"
              icon={<PlayIcon size={14} />}
              disabled={opening}
              onClick={async () => {
                setOpening(true);
                try {
                  await open(clara, {
                    id: front.id,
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
          {chat.model === undefined ? null : (
            <span class="work-when">
              {chat.model}
              {chat.effort === undefined ? '' : `, ${chat.effort}`}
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
