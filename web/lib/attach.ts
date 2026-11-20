/**
 * Attaching pasted or dropped images (D14), fetched the first time one comes so the board's
 * first load does not carry it. Each image is sent to `attachment.add` in base64, which keeps
 * it on the same route, key and checks as every other change; the server reads the type from
 * the bytes and answers with the Markdown that shows the image.
 */
import { ATTACHMENT_LIMIT } from '../../library/model/attachments.js';
import type { Clara } from '../state/context.js';
import { isRefusal } from '../state/store.js';

/** The box's text and selection when the image came. */
export interface Caret {
  value: string;
  start: number;
  end: number;
}

const MB = 1024 * 1024;

/** Bytes as base64, a slice at a time so a large image does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

/**
 * The text with `insert` in place of what was selected when the image came. When the text has
 * changed since, the selection no longer means the same place, so it goes at the end instead.
 */
export function placeText(now: string, at: Caret, insert: string): { text: string; caret: number } {
  if (now === at.value) {
    return {
      text: `${now.slice(0, at.start)}${insert}${now.slice(at.end)}`,
      caret: at.start + insert.length,
    };
  }
  const gap = now === '' || now.endsWith('\n') ? '' : '\n';
  const text = `${now}${gap}${insert}`;
  return { text, caret: text.length };
}

export async function attach(
  clara: Clara,
  id: string,
  files: readonly File[],
  box: HTMLTextAreaElement,
  at: Caret,
  set: (value: string) => void,
): Promise<void> {
  const { store } = clara;
  const lines: string[] = [];
  for (const file of files) {
    const name = file.name === '' ? 'image' : file.name;
    if (file.size > ATTACHMENT_LIMIT) {
      store.notify({
        tone: 'error',
        message: `${name} is ${(file.size / MB).toFixed(1)} MB, and an attachment can be at most ${ATTACHMENT_LIMIT / MB} MB.`,
        hint: 'Make it smaller, such as by cropping it or saving it as a JPEG, and paste it again.',
      });
      continue;
    }
    const data = toBase64(new Uint8Array(await file.arrayBuffer()));
    const answer = await store.act<{ markdown: string; name: string }>('attachment.add', {
      id,
      name,
      data,
    });
    if (isRefusal(answer)) continue;
    lines.push(answer.value.markdown);
    store.say(`Attached ${answer.value.name} to ${id}.`);
  }
  if (lines.length === 0) return;
  const insert = lines.join('\n');
  if (!box.isConnected) {
    // The editor was closed while the image was sent: it is saved, so say how to show it.
    store.notify({ tone: 'info', message: `Attached. Show it by writing ${insert}` });
    return;
  }
  const { text, caret } = placeText(box.value, at, insert);
  box.value = text;
  box.setSelectionRange(caret, caret);
  set(text);
}
