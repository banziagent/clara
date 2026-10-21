/**
 * The views this build has (web/views/registry.ts says what an entry holds). A view joins this
 * list once it is built and tested; until then the sidebar, the palette and `g` do not offer it.
 */
import { BoardIcon } from '../icons.js';
import { BoardView } from './board/board.js';
import type { ViewEntry } from './registry.js';

export const BUILT_VIEWS: readonly ViewEntry[] = [
  {
    name: 'board',
    title: 'Board',
    icon: BoardIcon,
    component: BoardView,
    filter: true,
    listed: true,
  },
];
