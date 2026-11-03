/**
 * The questions runs put to people (D8, D-107), kept with the runs on the machine running
 * them: `.clara/.local/asks/<run>/<id>.json`. An answer is written in one step that no other
 * process can come between, so a question is answered once, by whoever comes first: the
 * person, or the clock.
 */
import {
  type Ask,
  type AskAnswer,
  askKey,
  askSchema,
  parseAsk,
  runAsksPrefix,
} from '../model/ask.js';
import type { LocalStore } from '../storage/types.js';

export interface AskStore {
  /** Writes a new question, which must be valid: a bug that would store a bad one throws. */
  add(ask: Ask): Promise<void>;
  get(run: string, id: string): Promise<Ask | undefined>;
  /** The run's questions, oldest first. Ones that cannot be read are left out. */
  list(run: string): Promise<Ask[]>;
  /** The run's questions still waiting for an answer, oldest first. */
  waiting(run: string): Promise<Ask[]>;
  /**
   * Answers the question unless it has an answer already. Gives the question as it stands
   * afterwards, and whether this answer was the one taken; `undefined` when there is no such
   * question.
   */
  answer(
    run: string,
    id: string,
    answer: AskAnswer,
  ): Promise<{ ask: Ask; taken: boolean } | undefined>;
  /** Answers every question of the run still waiting, for when it ends: those it answered. */
  close(run: string, answer: AskAnswer): Promise<Ask[]>;
}

export function askStore(local: LocalStore): AskStore {
  const store: AskStore = {
    async add(ask) {
      const valid = askSchema.parse(ask);
      if (!(await local.swap(askKey(valid.run, valid.id), null, JSON.stringify(valid)))) {
        throw new Error(`The question ${valid.id} of run ${valid.run} exists already.`);
      }
    },
    async get(run, id) {
      const text = await local.get(askKey(run, id));
      return text === null ? undefined : parseAsk(text);
    },
    async list(run) {
      const asks: Ask[] = [];
      for (const key of await local.keys(runAsksPrefix(run))) {
        if (!key.endsWith('.json')) continue;
        const text = await local.get(key);
        const ask = text === null ? undefined : parseAsk(text);
        if (ask !== undefined && ask.run === run) asks.push(ask);
      }
      return asks.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async waiting(run) {
      return (await store.list(run)).filter((ask) => ask.answer === null);
    },
    async answer(run, id, answer) {
      const key = askKey(run, id);
      // Each round either writes the answer or finds one written: the question changes once.
      for (;;) {
        const text = await local.get(key);
        const ask = text === null ? undefined : parseAsk(text);
        if (text === null || ask === undefined) return undefined;
        if (ask.answer !== null) return { ask, taken: false };
        const answered = askSchema.parse({ ...ask, answer });
        if (await local.swap(key, text, JSON.stringify(answered))) {
          return { ask: answered, taken: true };
        }
      }
    },
    async close(run, answer) {
      const closed: Ask[] = [];
      for (const ask of await store.waiting(run)) {
        const result = await store.answer(run, ask.id, answer);
        if (result?.taken === true) closed.push(result.ask);
      }
      return closed;
    },
  };
  return store;
}
