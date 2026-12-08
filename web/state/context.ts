/**
 * What every part of the page reaches for: the board's store, the router and the settings an
 * embedding app chose. Given through context rather than imported, so a page can hold two
 * boards, and a test can hold one it made itself (C4.9).
 */
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Router } from './router.js';
import type { Store } from './store.js';
import type { Ui } from './ui.js';

export interface Clara {
  store: Store;
  router: Router;
  ui: Ui;
}

export const ClaraContext = createContext<Clara | undefined>(undefined);

/**
 * Whether the board can be changed from this page. On a read-only board, as the static board
 * is, no control that changes it is drawn (D-132). Nor is one on a hosted board read by a guest,
 * or by an account GitHub lets read the repository but not push to it (D-178).
 */
export function canChange(clara: Clara): boolean {
  const account = clara.store.account.value;
  return (
    clara.store.readOnly === undefined &&
    account?.signedIn !== false &&
    account?.canChange !== false
  );
}

export function useClara(): Clara {
  const clara = useContext(ClaraContext);
  if (clara === undefined) throw new Error('A Clara view was drawn outside <ClaraContext>.');
  return clara;
}
