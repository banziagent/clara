/**
 * The key a page sends with every call. `clara serve` prints a link with the key after `#`,
 * which a browser never sends anywhere. The page takes it from there, keeps it on this browser
 * so a new tab or a reload still works, and takes it out of the address bar at once, so it is
 * not left in history or in a screenshot (docs/SECURITY-MODEL.md).
 */
export const KEY_HEADER = 'X-Clara-Key';
export const KEY_STORE = 'clara.key';

interface Place {
  hash: string;
  pathname: string;
  search: string;
}

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY_PATTERN = /^[\w-]{16,128}$/;

/** Reads the key from the link or from this browser, and clears it from the address bar. */
export function takeKey(
  place: Place,
  replace: (url: string) => void,
  store: Store | undefined,
): string | undefined {
  const match = /^#key=([^&]*)/.exec(place.hash);
  if (match !== null) {
    let key = '';
    try {
      key = decodeURIComponent(match[1] ?? '');
    } catch {
      // An escape that does not decode is no key; the link is cleared all the same.
    }
    // `clara projects --open` adds `&to=projects`: the page opens there, and only a plain
    // view name is taken, so the link cannot carry anything else into the address.
    const to = /&to=([a-z]+)$/.exec(place.hash)?.[1] ?? 'board';
    replace(`${place.pathname}${place.search}#/${to}`);
    if (KEY_PATTERN.test(key)) {
      try {
        store?.setItem(KEY_STORE, key);
      } catch {
        // Storage is off in this browser: the key lives as long as the page.
      }
      return key;
    }
    return undefined;
  }
  try {
    const kept = store?.getItem(KEY_STORE) ?? undefined;
    return kept !== undefined && KEY_PATTERN.test(kept) ? kept : undefined;
  } catch {
    return undefined;
  }
}
