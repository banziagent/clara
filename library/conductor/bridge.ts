/**
 * The conductor's side of the approval bridge (D8, D-107). While the agent runs, its MCP
 * server writes the questions it asks into the run's folder; this watches the folder, so the
 * terminal that started the run can show each question and its answer, and closes whatever is
 * still waiting once the agent has stopped: no one is left to act on the answer.
 */
import type { Ask } from '../model/ask.js';
import type { AskStore } from './asks.js';

/** How often the conductor looks for questions and answers. */
export const ASK_WATCH_MS = 250;

/** Why a question the agent left behind is denied. */
export const AGENT_GONE = 'The agent stopped before anyone answered, so it is denied.';

export type AskChange = { type: 'ask'; ask: Ask } | { type: 'answered'; ask: Ask };

export interface AskWatch {
  /** Looks once more, closes what is still waiting, and stops watching. */
  stop(at: string): Promise<void>;
}

export function watchAsks(
  asks: AskStore,
  run: string,
  onChange: (change: AskChange) => void,
  pollMs = ASK_WATCH_MS,
): AskWatch {
  const asked = new Set<string>();
  const answered = new Set<string>();
  const report = (list: readonly Ask[]) => {
    for (const ask of list) {
      if (!asked.has(ask.id)) {
        asked.add(ask.id);
        onChange({ type: 'ask', ask: { ...ask, answer: null } });
      }
      if (ask.answer !== null && !answered.has(ask.id)) {
        answered.add(ask.id);
        onChange({ type: 'answered', ask });
      }
    }
  };
  // One look at a time: a slow disk never stacks them up.
  let looking: Promise<void> = Promise.resolve();
  const look = () => {
    looking = looking
      .then(async () => report(await asks.list(run)))
      .catch(() => {
        // A question half written, or a folder briefly gone: the next look sees it.
      });
    return looking;
  };
  const timer = setInterval(look, pollMs);
  return {
    async stop(at) {
      clearInterval(timer);
      await look();
      // A disk that fails here must not turn the run's outcome into an error: a question left
      // open is denied anyway, by the server still waiting on it, once the run has ended.
      const closed = await asks
        .close(run, { allow: false, by: 'system', at, note: AGENT_GONE })
        .catch(() => []);
      report(closed);
    },
  };
}
