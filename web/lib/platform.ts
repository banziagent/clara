/** Whether the keyboard has `⌘` for the shortcuts that other systems put on `Ctrl`. */
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The key held for a shortcut such as save, as the keyboard labels it. */
export const MOD_KEY = MAC ? '⌘' : 'Ctrl';
