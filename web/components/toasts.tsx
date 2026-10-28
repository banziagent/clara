/**
 * What just happened, bottom right (docs/DESIGN.md, "Toast"). An error stays until it is
 * dismissed; anything else leaves after five seconds, and waits while the pointer or the
 * keyboard is on it.
 */
import { useEffect, useRef } from 'preact/hooks';
import { AlertIcon, CloseIcon } from '../icons.js';
import { spans } from '../lib/format.js';
import { useClara } from '../state/context.js';
import type { Toast } from '../state/store.js';

const STAY_MS = 5000;

/** A message as the board words it, with the commands it quotes shown as code. */
function Said({ text }: { text: string }) {
  return (
    <>
      {spans(text).map((span) => (span.code ? <code key={span.at}>{span.text}</code> : span.text))}
    </>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const { store } = useClara();
  const held = useRef(false);
  const left = useRef(STAY_MS);
  const started = useRef(Date.now());

  useEffect(() => {
    if (toast.tone === 'error') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      started.current = Date.now();
      timer = setTimeout(() => store.dismiss(toast.id), left.current);
    };
    const pause = () => {
      if (held.current) return;
      held.current = true;
      clearTimeout(timer);
      left.current = Math.max(1000, left.current - (Date.now() - started.current));
    };
    const resume = () => {
      if (!held.current) return;
      held.current = false;
      run();
    };
    run();
    const node = document.getElementById(`toast-${toast.id}`);
    node?.addEventListener('pointerenter', pause);
    node?.addEventListener('pointerleave', resume);
    node?.addEventListener('focusin', pause);
    node?.addEventListener('focusout', resume);
    return () => {
      clearTimeout(timer);
      node?.removeEventListener('pointerenter', pause);
      node?.removeEventListener('pointerleave', resume);
      node?.removeEventListener('focusin', pause);
      node?.removeEventListener('focusout', resume);
    };
  }, [toast.id, toast.tone, store]);

  return (
    <li id={`toast-${toast.id}`} class={`toast toast-${toast.tone}`}>
      {toast.tone === 'error' ? <AlertIcon class="toast-icon" /> : null}
      <div class="toast-text">
        <p class="toast-message">
          <Said text={toast.message} />
        </p>
        {toast.hint === undefined || toast.hint === '' ? null : (
          <p class="toast-hint">
            <Said text={toast.hint} />
          </p>
        )}
      </div>
      {toast.action === undefined ? null : (
        <button
          type="button"
          class="toast-action"
          onClick={() => {
            toast.action?.run();
            store.dismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        class="toast-close"
        aria-label="Dismiss"
        onClick={() => store.dismiss(toast.id)}
      >
        <CloseIcon size={14} />
      </button>
    </li>
  );
}

export function Toasts() {
  const { store } = useClara();
  const toasts = store.toasts.value;
  // Two regions, both always there so a screen reader hears what is added to either: an
  // error is said at once, interrupting; anything else waits its turn.
  return (
    <section class="toasts" aria-label="Notifications">
      <ol class="toast-list toast-errors" aria-live="assertive" aria-relevant="additions">
        {toasts
          .filter((toast) => toast.tone === 'error')
          .map((toast) => (
            <ToastItem key={toast.id} toast={toast} />
          ))}
      </ol>
      <ol class="toast-list" aria-live="polite" aria-relevant="additions">
        {toasts
          .filter((toast) => toast.tone !== 'error')
          .map((toast) => (
            <ToastItem key={toast.id} toast={toast} />
          ))}
      </ol>
    </section>
  );
}

/** The polite live region where others' changes to the board are announced. */
export function Announcer() {
  const { store } = useClara();
  return (
    <div class="visually-hidden" aria-live="polite" aria-atomic="true">
      {store.announcement.value}
    </div>
  );
}
