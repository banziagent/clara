import { describe, expect, it } from 'vitest';
import { afterSend } from '../../../web/lib/sent.js';

describe('what a box keeps once its text was sent', () => {
  it('empties when it holds just what was sent', () => {
    expect(afterSend('Looks right.', 'Looks right.')).toBe('');
  });

  it('keeps what was typed while it sent, without the sent words', () => {
    expect(afterSend('Looks right.\n\nOne more thing', 'Looks right.')).toBe('One more thing');
    expect(afterSend('Looks right. Also', 'Looks right.')).toBe('Also');
  });

  it('keeps all of it when the sent words were changed while it sent', () => {
    expect(afterSend('Looks wrong.', 'Looks right.')).toBe('Looks wrong.');
    expect(afterSend('', 'Looks right.')).toBe('');
  });
});
