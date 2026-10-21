/**
 * Server-Sent Events, read by hand from a fetch body. `EventSource` cannot send a header, and
 * the key must travel in one (docs/SECURITY-MODEL.md), so the page reads the stream itself.
 * This follows the WHATWG parsing rules for the fields Clara sends: `event`, `data` and
 * comments, with any of the three line endings.
 */
export type SseHandler = (event: string, data: string) => void;

export interface SseParser {
  push(chunk: string): void;
}

export function sseParser(handle: SseHandler): SseParser {
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let pendingCr = false;

  const line = (text: string) => {
    if (text === '') {
      if (data.length > 0) handle(event === '' ? 'message' : event, data.join('\n'));
      event = '';
      data = [];
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  };

  return {
    push(chunk) {
      let text = chunk;
      // A CR at the end of the last chunk and an LF at the start of this one are one ending.
      if (pendingCr && text.startsWith('\n')) text = text.slice(1);
      pendingCr = false;
      buffer += text;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const char = buffer[i];
        if (char !== '\n' && char !== '\r') continue;
        line(buffer.slice(start, i));
        if (char === '\r') {
          if (i + 1 === buffer.length) pendingCr = true;
          else if (buffer[i + 1] === '\n') i++;
        }
        start = i + 1;
      }
      buffer = buffer.slice(start);
    },
  };
}
