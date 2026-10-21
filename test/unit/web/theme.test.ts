/** Light, dark or the system's, remembered on this browser. */
import { describe, expect, it } from 'vitest';
import { applyTheme, readTheme, shownTheme, THEME_STORE } from '../../../web/lib/theme.js';

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('theme', () => {
  it('remembers a choice made by hand and forgets it for the system', () => {
    const store = memory();
    const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
    applyTheme('dark', root, store);
    expect(root.dataset.theme).toBe('dark');
    expect(readTheme(store)).toBe('dark');
    applyTheme('system', root, store);
    expect(root.dataset.theme).toBeUndefined();
    expect(store.data.has(THEME_STORE)).toBe(false);
    expect(readTheme(store)).toBe('system');
  });

  it('reads anything else as the system theme, and survives storage that throws', () => {
    const store = memory();
    store.data.set(THEME_STORE, 'purple');
    expect(readTheme(store)).toBe('system');
    expect(readTheme(undefined)).toBe('system');
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readTheme(broken)).toBe('system');
    const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
    applyTheme('light', root, broken);
    expect(root.dataset.theme).toBe('light');
  });

  it('says which theme shows', () => {
    expect(shownTheme('system', true)).toBe('dark');
    expect(shownTheme('system', false)).toBe('light');
    expect(shownTheme('light', true)).toBe('light');
  });
});
