/**
 * Ticket text on the page, made safe (`lib/markdown.ts`). The renderer is a chunk of its own,
 * fetched the first time any text is shown; until it arrives the text shows as written, so
 * nothing waits on a spinner.
 *
 * An attachment's image is fetched from the board's server once the text is drawn; with no
 * server to ask, its alt text shows instead.
 *
 * Task boxes tick in place when `onToggle` is given. A box being saved cannot be clicked
 * again, and goes back as it was if the board says no.
 */
import { signal } from '@preact/signals';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { ClaraContext } from '../state/context.js';

type Renderer = typeof import('../lib/markdown.js');

// Code, not state: once loaded, the renderer is the same for every board on the page.
const renderer = signal<Renderer | undefined>(undefined);
let loading: Promise<void> | undefined;

/** Starts fetching the renderer, if it is not here yet. */
export function loadMarkdown(): Promise<void> {
  loading ??= import('../lib/markdown.js').then(
    (module) => {
      renderer.value = module;
    },
    () => {
      // Tried again the next time text is shown; until then it shows as written.
      loading = undefined;
    },
  );
  return loading;
}

/** The text with one task box changed, or nothing when the box has moved in the text. */
export function setTask(source: string, offset: number, done: boolean): string | undefined {
  return renderer.value?.setTask(source, offset, done);
}

export interface MarkdownProps {
  text: string;
  class?: string;
  /** Ticks a box: its place in the text and its new state. True when it was saved. */
  onToggle?: (offset: number, done: boolean) => Promise<boolean>;
  /** Where a note's `[[wikilink]]` goes on this page; without it a wikilink shows as written. */
  wikilink?: (target: string) => { href: string; ghost: boolean };
}

export function Markdown({ text, class: className, onToggle, wikilink }: MarkdownProps) {
  const module = renderer.value;
  useEffect(() => {
    if (module === undefined) void loadMarkdown();
  }, [module]);
  const live = onToggle !== undefined;
  const rendered = useMemo(
    () =>
      module?.renderSafe(text, { tasks: live, ...(wikilink === undefined ? {} : { wikilink }) }),
    [module, text, live, wikilink],
  );
  const holder = useRef<HTMLDivElement>(null);
  const load = useContext(ClaraContext)?.store.attachment;
  useLayoutEffect(() => {
    if (holder.current !== null) module?.showAttachments(holder.current, load);
  }, [rendered?.html, module, load]);
  // Boxes whose tick is being saved: clicking one again does nothing until the board answers.
  const saving = useRef(new Set<number>());
  // The box ticked from the keyboard. A saved tick redraws the text; the focus goes back to the
  // same box, so the next Space or Tab carries on from where the person was.
  const refocus = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const index = refocus.current;
    if (index === undefined) return;
    const box = holder.current?.querySelector<HTMLInputElement>(`input[data-task="${index}"]`);
    if (box !== null && box !== undefined && document.activeElement !== box) box.focus();
  }, [rendered?.html]);

  const classes = className === undefined ? 'prose' : `prose ${className}`;
  if (rendered === undefined) return <div class={`${classes} prose-plain`}>{text}</div>;
  const taskOf = (target: EventTarget | null) =>
    target instanceof HTMLInputElement && target.dataset.task !== undefined
      ? Number(target.dataset.task)
      : undefined;
  return (
    <div
      ref={holder}
      class={classes}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
      onChange={async (event) => {
        const index = taskOf(event.target);
        const box = event.target as HTMLInputElement;
        const offset = index === undefined ? undefined : rendered.tasks[index];
        if (index === undefined || offset === undefined || onToggle === undefined) return;
        const done = box.checked;
        if (saving.current.has(index)) {
          box.checked = !done;
          return;
        }
        refocus.current = document.activeElement === box ? index : undefined;
        saving.current.add(index);
        box.setAttribute('aria-busy', 'true');
        const saved = await onToggle(offset, done);
        saving.current.delete(index);
        box.removeAttribute('aria-busy');
        // Turned down: the box goes back. Saved: the text is redrawn with the box as ticked.
        if (!saved && box.isConnected) box.checked = !done;
      }}
    />
  );
}
