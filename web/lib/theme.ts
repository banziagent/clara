/**
 * Light, dark, or whatever the system says (docs/DESIGN.md, "Accessibility"). A choice made by
 * hand is remembered on this browser; the tokens do the rest (`styles/tokens.css`).
 */
export type Theme = 'system' | 'light' | 'dark';

export const THEME_STORE = 'clara.theme';

export function readTheme(store: Pick<Storage, 'getItem'> | undefined): Theme {
  try {
    const kept = store?.getItem(THEME_STORE);
    return kept === 'light' || kept === 'dark' ? kept : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(
  theme: Theme,
  root: HTMLElement,
  store: Pick<Storage, 'setItem' | 'removeItem'> | undefined,
): void {
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  try {
    if (theme === 'system') store?.removeItem(THEME_STORE);
    else store?.setItem(THEME_STORE, theme);
  } catch {
    // Not remembered in this browser; the choice holds until the page closes.
  }
}

/** The theme the page shows now, for the toggle's label. */
export function shownTheme(theme: Theme, prefersDark: boolean): 'light' | 'dark' {
  return theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
}
