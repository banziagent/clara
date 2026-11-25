/**
 * Agents (D-164): the Claude Code chats on this machine, the open ones first, then the ones
 * that ended; and, as a second tab, the headless runs Clara started itself. A chat is opened
 * from a ticket's Work block or with `clara start`; the planning chat joins when it first
 * calls one of Clara's tools.
 *
 * Ticket titles are written by agents and strangers, so they are shown as text, never markup.
 */

import type { Chat } from '../../client/types.js';
import { Button, EmptyState, Time } from '../../components/ui.js';
import { ViewTabs } from '../../components/view-tabs.js';
import { CopyIcon } from '../../icons.js';
import { plural } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { RunsView } from '../runs/runs.js';
import { chatWords } from '../ticket/work.js';

/** How many ended chats are listed. */
const ENDED_SHOWN = 20;

/** What to say to Claude Code to start planning with Clara. */
export const FIRST_WORDS = 'Use Clara to plan this project.';

/** The open chats, those waiting for the person first, then the newest. */
export function openFirst(chats: readonly Chat[]): Chat[] {
  return chats
    .filter((chat) => chat.live)
    .sort(
      (a, b) =>
        Number(b.state === 'waiting') - Number(a.state === 'waiting') ||
        b.started.localeCompare(a.started),
    );
}

/** A chat as it reads in the list: an open one as it is, a closed one as ended. */
export function asShown(chat: Chat): Chat {
  return chat.live || chat.state === 'ended' ? chat : { ...chat, state: 'ended' };
}

export function ChatRow({ chat }: { chat: Chat }) {
  const { store } = useClara();
  const shown = asShown(chat);
  const card = chat.ticket === undefined ? undefined : store.byId.value.get(chat.ticket);
  return (
    <li class={`chat-row chat-row-${shown.state}`}>
      <span class="chat-dot" aria-hidden="true" />
      <span class="chat-what">
        {chat.ticket === undefined ? (
          <span class="chat-ticket">The planning chat</span>
        ) : (
          <a
            class="chat-ticket"
            href={formatRoute({ view: 'agents', params: {}, ticket: chat.ticket })}
          >
            <span class="chat-id">{chat.ticket}</span>
            {card === undefined ? null : <span class="chat-title">{card.title}</span>}
          </a>
        )}
        <span class="chat-words">{chatWords(shown)}.</span>
        <span class="chat-facts">
          {chat.model === undefined ? null : (
            <span>
              {chat.model}
              {chat.effort === undefined ? '' : `, ${chat.effort}`}
            </span>
          )}
          <span>
            Started <Time iso={chat.started} now={store.clock.value} />
          </span>
          {chat.calls === 0 ? null : <span>{plural(chat.calls, 'call')} to Clara</span>}
        </span>
      </span>
    </li>
  );
}

async function copyFirstWords(notify: ReturnType<typeof useClara>['store']['notify']) {
  try {
    await navigator.clipboard.writeText(FIRST_WORDS);
    notify({ tone: 'info', message: 'Copied. Paste it into Claude Code in this project.' });
  } catch {
    notify({
      tone: 'error',
      message: 'The browser did not let the page copy.',
      hint: `Type it yourself: ${FIRST_WORDS}`,
    });
  }
}

function Chats() {
  const { store } = useClara();
  const all = store.chats.value?.chats ?? [];
  const open = openFirst(all);
  const ended = all.filter((chat) => !chat.live).slice(0, ENDED_SHOWN);
  if (all.length === 0) {
    return (
      <div class="agents-empty">
        <EmptyState
          title="No chats yet."
          action={
            <Button icon={<CopyIcon size={14} />} onClick={() => void copyFirstWords(store.notify)}>
              Copy what to say
            </Button>
          }
        >
          In Claude Code, in this project, say “{FIRST_WORDS}” Claude writes the plan on this board.
          Each ticket then opens its own chat from its Work block, or with{' '}
          <code>npx clara start</code> and the ticket’s id.
        </EmptyState>
      </div>
    );
  }
  return (
    <div class="agents-chats">
      <section aria-labelledby="agents-open">
        <h2 class="agents-heading" id="agents-open">
          Open now <span class="agents-count">{open.length}</span>
        </h2>
        {open.length === 0 ? (
          <p class="agents-none">No chat is open. Start one from a ticket.</p>
        ) : (
          <ul class="chat-list">
            {open.map((chat) => (
              <ChatRow key={chat.id} chat={chat} />
            ))}
          </ul>
        )}
      </section>
      {ended.length === 0 ? null : (
        <section aria-labelledby="agents-ended">
          <h2 class="agents-heading" id="agents-ended">
            Ended
          </h2>
          <ul class="chat-list">
            {ended.map((chat) => (
              <ChatRow key={chat.id} chat={chat} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function AgentsView() {
  const { router } = useClara();
  const params = router.route.value.params;
  const runs = params.show === 'runs' || params.run !== undefined;
  return (
    <div class="agents">
      <div class="agents-bar">
        <ViewTabs
          label="Show"
          tabs={[
            { href: formatRoute({ view: 'agents', params: {} }), title: 'Chats', here: !runs },
            {
              href: formatRoute({ view: 'agents', params: { show: 'runs' } }),
              title: 'Headless runs',
              here: runs,
            },
          ]}
        />
      </div>
      <div class="agents-body">{runs ? <RunsView /> : <Chats />}</div>
    </div>
  );
}
