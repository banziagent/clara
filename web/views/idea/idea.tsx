/**
 * The idea (SPEC D7): `idea.md`, what the project is for in the words of the people who own
 * it, written on one side; on the other, as it reads or the plan an agent proposed from it, as
 * a tree to edit and apply (D10). The plan is fetched the first time it is shown.
 *
 * Which of the two shows beside the text is in the address (`side=plan`), so a link can open
 * the plan; a narrow screen shows one of the three at a time.
 *
 * What is being written lives in `ui.drafts` with the text it started from, so going to
 * another view and back loses nothing, and saving over a newer idea is refused instead of
 * putting one person's words over another's unseen. While nothing is typed the editor follows
 * the idea as the board has it, so a save from another tab shows here at once.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CallError } from '../../client/types.js';
import { lazy } from '../../components/lazy.js';
import { Markdown } from '../../components/markdown.js';
import { Button, EmptyState, Kbd } from '../../components/ui.js';
import { isAgent, plural } from '../../lib/format.js';
import { MAC, MOD_KEY } from '../../lib/platform.js';
import { useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import { type Dated, IDEA_LIMIT, newest, stateOf, wordCount } from './facts.js';

interface Idea {
  text: string;
  exists: boolean;
}

const PlanPane = lazy(() => import('./plan.js').then((module) => module.PlanPane));

type Side = 'read' | 'plan';

const SIDE_WORDS: Readonly<Record<'write' | Side, string>> = {
  write: 'Write',
  read: 'Preview',
  plan: 'Plan',
};

const DRAFT = 'idea';
const BASE = 'idea-base';
/** How long the preview waits after a key, so a long idea is not drawn again on every one. */
const PREVIEW_MS = 150;

export function IdeaView() {
  const clara = useClara();
  const { store, router, ui } = clara;
  const { drafts } = ui;
  const version = store.board.value?.version ?? '';
  const me = store.me.value;

  const [reading, setReading] = useState<{ idea: Idea | CallError; at: number }>();
  const [again, setAgain] = useState(0);
  const [saved, setSaved] = useState<Dated>();
  const [draft, setDraftState] = useState(drafts.get(DRAFT));
  const [base, setBaseState] = useState(drafts.get(BASE));
  const [saving, setSaving] = useState(false);
  const side: Side = router.route.value.params.side === 'plan' ? 'plan' : 'read';
  // On a narrow screen: the text, or what is beside it. A link to the plan opens the plan.
  const [pane, setPane] = useState<'write' | 'side'>(side === 'plan' ? 'side' : 'write');
  const show = (next: 'write' | Side) => {
    if (next === 'write') {
      setPane('write');
      return;
    }
    setPane('side');
    router.setParams({ side: next === 'plan' ? 'plan' : '' });
  };

  useEffect(() => {
    let live = true;
    const at = performance.now();
    void store.read<Idea>('idea.get', {}).then((idea) => {
      if (live) setReading({ idea, at });
    });
    return () => {
      live = false;
    };
  }, [store, version, again]);

  const read = reading === undefined || isRefusal(reading.idea) ? undefined : reading.idea;
  const current = newest(
    read === undefined || reading === undefined ? undefined : { text: read.text, at: reading.at },
    saved,
  )?.text;
  const text = draft ?? current ?? '';
  const start = base ?? current ?? '';
  const state = current === undefined ? 'saved' : stateOf(text, start, current);
  const dirty = state !== 'saved';

  const keep = (next: string | undefined, from: string | undefined) => {
    if (next === undefined || from === undefined) {
      drafts.delete(DRAFT);
      drafts.delete(BASE);
    } else {
      drafts.set(DRAFT, next);
      drafts.set(BASE, from);
    }
    setDraftState(next);
    setBaseState(from);
  };

  const write = (value: string) => {
    if (current === undefined) return;
    const from = base ?? current;
    // Typed back to where it started: nothing to save, and the editor follows the board again.
    if (value === from) keep(undefined, undefined);
    else keep(value, from);
  };

  const save = async (over = false) => {
    if (current === undefined || saving) return;
    if (state === 'saved' || state === 'too-long' || (state === 'stale' && !over)) return;
    const from = over ? current : start;
    setSaving(true);
    const result = await store.act<Idea>('idea.update', { text, base: from }, { quiet: true });
    setSaving(false);
    if (isRefusal(result)) {
      if (result.code === 'STALE_EDIT') setAgain((count) => count + 1);
      else store.notify({ tone: 'error', message: result.message, hint: result.hint });
      return;
    }
    setSaved({ text: result.value.text, at: performance.now() });
    keep(undefined, undefined);
  };

  const loadTheirs = () => {
    // Undone, the edit comes back as it was, still over the older text, so it still asks.
    const mine = text;
    const from = start;
    keep(undefined, undefined);
    store.notify({
      tone: 'info',
      message: 'Loaded the idea as it is now.',
      action: { label: 'Bring mine back', run: () => keep(mine, from) },
    });
  };

  // `⌘ S` or `Ctrl S` saves from anywhere on this view, not only from the text.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      void saveRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Leaving the page with words not saved asks first; going to another view keeps them.
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  // The preview catches up a moment after the typing stops.
  const [preview, setPreview] = useState(text);
  useEffect(() => {
    if (preview === text) return;
    const timer = setTimeout(() => setPreview(text), PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [text, preview]);

  if (reading === undefined) return <div class="idea" aria-busy="true" />;
  if (isRefusal(reading.idea)) {
    return (
      <div class="idea">
        <EmptyState
          title={reading.idea.message}
          action={<Button onClick={() => setAgain((count) => count + 1)}>Try again</Button>}
        >
          {reading.idea.hint}
        </EmptyState>
      </div>
    );
  }

  const agent = me !== undefined && isAgent(me);
  const words = wordCount(text);
  const status = saving
    ? 'Saving…'
    : state === 'unsaved'
      ? 'Not saved'
      : state === 'stale'
        ? 'Not saved: changed elsewhere'
        : state === 'too-long'
          ? `Too long to save, by ${plural(text.length - IDEA_LIMIT, 'character')}`
          : read?.exists === true || saved !== undefined
            ? 'Saved'
            : 'Not written yet';

  return (
    <div class="idea">
      <div class="idea-bar">
        <fieldset class="segmented idea-switch">
          <legend class="visually-hidden">Show</legend>
          {(['write', 'read', 'plan'] as const).map((value) => (
            <label key={value} class="segmented-option">
              <input
                type="radio"
                name="idea-pane"
                value={value}
                checked={value === 'write' ? pane === 'write' : pane === 'side' && side === value}
                onChange={() => show(value)}
              />
              <span>{SIDE_WORDS[value]}</span>
            </label>
          ))}
        </fieldset>
        <p class="idea-status">
          <span role="status">{status}</span>
          <span class="idea-words">{plural(words, 'word')}</span>
        </p>
        {agent ? null : (
          <Button
            kind="primary"
            size="sm"
            // Over a newer idea, the notice below asks which text to keep.
            disabled={saving || state !== 'unsaved'}
            aria-keyshortcuts={MAC ? 'Meta+S' : 'Control+S'}
            onClick={() => void save()}
          >
            Save the idea
          </Button>
        )}
      </div>

      {state === 'stale' ? (
        <div class="idea-notice" role="alert">
          <p>
            Someone saved the idea while you were writing. Your words are still here: save them in
            place of theirs, or load theirs.
          </p>
          <div class="idea-notice-actions">
            <Button size="sm" onClick={loadTheirs}>
              Load theirs
            </Button>
            <Button size="sm" kind="primary" onClick={() => void save(true)}>
              Save mine
            </Button>
          </div>
        </div>
      ) : null}

      <div class="idea-panes">
        <section
          class={pane === 'write' ? 'idea-pane' : 'idea-pane idea-pane-off'}
          aria-labelledby="idea-write"
        >
          <h2 class="idea-caption" id="idea-write">
            Markdown
          </h2>
          <label class="visually-hidden" for="idea-text">
            The idea, in Markdown
          </label>
          <textarea
            id="idea-text"
            class="textarea idea-text"
            value={text}
            readOnly={agent}
            spellcheck
            placeholder="What is this project for, who is it for, and what does done look like?"
            aria-describedby="idea-help"
            onInput={(event) => write(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <p class="idea-help" id="idea-help">
            {agent ? (
              'Only people write the idea; agents read it before they start.'
            ) : (
              <>
                Every ticket’s context pack carries the start of the idea, down to the first
                second-level heading. Save with <Kbd>{MOD_KEY}</Kbd> <Kbd>S</Kbd>.
              </>
            )}
          </p>
        </section>
        <section
          class={pane === 'side' ? 'idea-pane' : 'idea-pane idea-pane-off'}
          aria-labelledby="idea-read"
        >
          <div class="idea-side-bar">
            <h2 class="visually-hidden" id="idea-read">
              {SIDE_WORDS[side]}
            </h2>
            <fieldset class="segmented">
              <legend class="visually-hidden">Beside the idea</legend>
              {(['read', 'plan'] as const).map((value) => (
                <label key={value} class="segmented-option">
                  <input
                    type="radio"
                    name="idea-side"
                    value={value}
                    checked={side === value}
                    onChange={() => show(value)}
                    onFocus={value === 'plan' ? () => void PlanPane.preload() : undefined}
                    onPointerEnter={value === 'plan' ? () => void PlanPane.preload() : undefined}
                  />
                  <span>{SIDE_WORDS[value]}</span>
                </label>
              ))}
            </fieldset>
          </div>
          {side === 'plan' ? (
            // Every plan holds something to tab to, which scrolls the side as it goes.
            <div class="idea-preview idea-plan">
              <PlanPane />
            </div>
          ) : (
            <div class="idea-preview">
              {preview.trim() === '' ? (
                <p class="idea-empty">How the idea reads shows here as you write it.</p>
              ) : (
                <Markdown text={preview} />
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
