/**
 * An image pasted or dropped into a ticket's text is attached to the ticket (D14), and the
 * Markdown that shows it goes in where the cursor was. Only the check for an image is here,
 * on the board's first load; reading and sending the file is a chunk of its own
 * (`lib/attach.ts`), fetched the first time an image comes.
 */
import { type Clara, canChange } from '../../state/context.js';

/** Puts the text in the box: what the box's own input handler does with what is typed. */
export type SetText = (value: string) => void;

/** Lets a file be dropped on the box, rather than the browser opening it in the tab. */
export function allowDrop(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
}

/** Attaches the images a paste or a drop carries; anything else is left to the browser. */
export function attachImages(
  event: ClipboardEvent | DragEvent,
  clara: Clara,
  id: string,
  set: SetText,
): void {
  const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
  const files = [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'));
  const box = event.currentTarget;
  if (files.length === 0 || !canChange(clara) || !(box instanceof HTMLTextAreaElement)) return;
  event.preventDefault();
  const at = { value: box.value, start: box.selectionStart, end: box.selectionEnd };
  import('../../lib/attach.js').then(
    (module) => module.attach(clara, id, files, box, at, set),
    () =>
      clara.store.notify({
        tone: 'error',
        message: 'The image could not be attached.',
        hint: 'Check that `clara serve` is still running, then paste it again.',
      }),
  );
}
