/**
 * What a person says in Claude Code to start planning with Clara, and the button that copies
 * it: the Agents page, Home and the Plan page give the same words.
 */
export const FIRST_WORDS = 'Use Clara to plan this project.';

interface Notice {
  tone: 'info' | 'error';
  message: string;
  hint?: string;
}

export async function copyFirstWords(notify: (notice: Notice) => unknown): Promise<void> {
  try {
    await navigator.clipboard.writeText(FIRST_WORDS);
    notify({ tone: 'info', message: 'Copied. Paste it into Claude Code in this project.' });
  } catch {
    notify({
      tone: 'error',
      message: 'The browser did not let the page copy.',
      hint: `Type it yourself: ${FIRST_WORDS}`,
    });
  }
}
