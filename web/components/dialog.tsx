/**
 * A modal on the native `<dialog>`, so the browser keeps the keyboard inside it, closes it on
 * Escape and gives focus back where it was. Its contents exist only while it is open, so a
 * closed dialog keeps no stale form behind.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { CloseIcon } from '../icons.js';

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  size = 'md',
  label,
  reading = false,
  class: className,
}: {
  open: boolean;
  title?: string;
  /** For a dialog with no visible title, such as the palette. */
  label?: string;
  onClose(): void;
  children: ComponentChildren;
  footer?: ComponentChildren;
  size?: 'sm' | 'md' | 'lg';
  /**
   * For a dialog of text with nothing to press in it, such as the shortcuts: its body takes the
   * focus, so the arrow keys scroll it when it is taller than the screen.
   */
  reading?: boolean;
  class?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useRef(`dialog-${Math.random().toString(36).slice(2, 9)}`);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    const cancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    const outside = (event: MouseEvent) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('click', outside);
    return () => {
      dialog.removeEventListener('cancel', cancel);
      dialog.removeEventListener('click', outside);
    };
  }, [onClose]);

  // The element stays while closed, so `close()` hands focus back to where it came from.
  return (
    <dialog
      ref={ref}
      class={`dialog dialog-${size}${className === undefined ? '' : ` ${className}`}`}
      aria-labelledby={title === undefined ? undefined : titleId.current}
      aria-label={title === undefined ? label : undefined}
    >
      {open ? (
        <div class="dialog-box">
          {title === undefined ? null : (
            <header class="dialog-header">
              <h2 class="dialog-title" id={titleId.current}>
                {title}
              </h2>
              <button type="button" class="dialog-close" aria-label="Close" onClick={onClose}>
                <CloseIcon />
              </button>
            </header>
          )}
          {reading ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must take the keyboard.
            <section class="dialog-body" tabIndex={0} aria-label={title ?? label}>
              {children}
            </section>
          ) : (
            <div class="dialog-body">{children}</div>
          )}
          {footer === undefined ? null : <footer class="dialog-footer">{footer}</footer>}
        </div>
      ) : null}
    </dialog>
  );
}
