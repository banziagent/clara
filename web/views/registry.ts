/**
 * The views this page has, in the order the sidebar lists them. A view appears here only once
 * it is built and tested, so the sidebar, the palette and `g` never lead somewhere empty.
 */
import type { ComponentType } from 'preact';
import type { Icon } from '../icons.js';
import type { ViewName } from '../state/router.js';

export interface ViewEntry {
  name: ViewName;
  title: string;
  icon: Icon;
  component: ComponentType;
  /** Takes a query in the header's filter. */
  filter: boolean;
  /** Listed in the sidebar; "needs you" is reached from the header's counter instead. */
  listed: boolean;
  /** Offered only when the board is one project of a workspace. */
  workspace?: boolean;
  /** Offered only when the server lists every Clara project on this machine (D-166). */
  machine?: boolean;
  /** The listed view the sidebar marks while this unlisted one shows, as Board for the graph. */
  under?: ViewName;
}
