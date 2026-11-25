/**
 * The page's keyboard (docs/DESIGN.md, "Keyboard"). Single keys act only when no text field
 * has the keyboard, so typing a ticket's title never moves a card; `Ctrl K` and `⌘ K` work
 * from anywhere. Moving between cards and picking one up belong to the board, which has the
 * cards in hand; everything that works from any view is here. On a board that cannot be
 * changed, the keys that would change it do nothing, and the `?` sheet leaves them out.
 */
import { openPicker, type PickerKind } from '../state/actions.js';
import { type Clara, canChange } from '../state/context.js';
import type { ViewName } from '../state/router.js';

/** The parts of a keyboard event this needs, so a test can make one by hand. */
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
  defaultPrevented: boolean;
  preventDefault(): void;
}

/** `g` then one of these goes to a view. */
export const GO_KEYS: Readonly<Record<string, ViewName>> = {
  b: 'board',
  l: 'backlog',
  s: 'sprint',
  g: 'graph',
  r: 'review',
  u: 'agents',
  a: 'activity',
  i: 'idea',
  d: 'docs',
  p: 'project',
  o: 'plan',
  n: 'insights',
  ',': 'settings',
  h: 'home',
  m: 'brain',
};

const PICKER_KEYS: Readonly<Record<string, PickerKind>> = {
  s: 'status',
  a: 'assignee',
  p: 'priority',
};

/** How long `g` waits for the second key. */
export const SEQUENCE_MS = 1500;

const NOT_TYPING = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'submit', 'reset']);

/** Whether the keyboard is in a place where a letter is text, not a shortcut. */
export function isTyping(target: unknown): boolean {
  if (target === null || typeof target !== 'object') return false;
  const element = target as { tagName?: string; type?: string; isContentEditable?: boolean };
  const tag = element.tagName?.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') return !NOT_TYPING.has(element.type ?? 'text');
  return element.isContentEditable === true;
}

/** Whether a dialog, the palette or a picker has the keyboard. */
function overlayOpen(clara: Clara): boolean {
  const { ui } = clara;
  return (
    ui.palette.value ||
    ui.shortcuts.value ||
    ui.nav.value ||
    ui.picker.value !== undefined ||
    ui.creating.value !== undefined
  );
}

export function createKeys(
  clara: Clara,
  options: {
    /** The views this page has, so `g` never goes to one it does not. */
    views: readonly ViewName[];
    /** Views with a filter that `/` can focus. */
    filtered: readonly ViewName[];
    now?: () => number;
  },
): (event: KeyPress) => void {
  const now = options.now ?? Date.now;
  let sequence = Number.NEGATIVE_INFINITY;
  const go = (view: ViewName) => clara.router.go({ view, params: {} });

  return (event) => {
    const { ui, router } = clara;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      const opening = !ui.palette.value;
      ui.picker.value = undefined;
      ui.shortcuts.value = false;
      ui.palette.value = opening;
      return;
    }
    if (event.defaultPrevented || overlayOpen(clara)) return;
    if (event.key === 'Escape') {
      if (router.route.value.ticket !== undefined && !isTyping(event.target)) {
        event.preventDefault();
        router.closeTicket();
      }
      return;
    }
    if (mod || event.altKey || isTyping(event.target)) return;

    if (now() - sequence < SEQUENCE_MS) {
      sequence = Number.NEGATIVE_INFINITY;
      const view = GO_KEYS[event.key];
      if (view !== undefined && options.views.includes(view)) {
        event.preventDefault();
        go(view);
      }
      return;
    }

    const changes = canChange(clara);
    const kind = PICKER_KEYS[event.key];
    if (kind !== undefined) {
      // Every picker changes the ticket, so on a snapshot the letter stays a plain letter.
      if (!changes) return;
      const id = router.route.value.ticket ?? ui.focused.value;
      if (id !== undefined && openPicker(clara, kind, id)) event.preventDefault();
      return;
    }
    switch (event.key) {
      case 'g':
        sequence = now();
        return;
      case 'c':
        if (!changes) return;
        event.preventDefault();
        ui.creating.value = {};
        return;
      case '/':
        if (options.filtered.includes(router.route.value.view)) {
          event.preventDefault();
          ui.filterFocus.value++;
        }
        return;
      case '?':
        event.preventDefault();
        ui.shortcuts.value = true;
        return;
      case 'n':
        if (options.views.includes('needs')) {
          event.preventDefault();
          go('needs');
        }
        return;
    }
  };
}

export interface Shortcut {
  keys: string[][];
  does: string;
  /** It changes the board, so a board that cannot be changed has no such key. */
  changes?: true;
  /** It works only on, or goes only to, this view. */
  view?: ViewName;
}

/** Every shortcut, for the `?` sheet; the same table as docs/DESIGN.md. */
export const SHORTCUTS: readonly Shortcut[] = [
  {
    keys: [
      ['Ctrl', 'K'],
      ['⌘', 'K'],
    ],
    does: 'Open the command palette',
  },
  { keys: [['c']], does: 'Add a ticket', changes: true },
  { keys: [['/']], does: 'Filter the view' },
  { keys: [['j'], ['k'], ['↑'], ['↓']], does: 'Move between cards or rows' },
  { keys: [['Enter']], does: 'Open the focused ticket' },
  { keys: [['Escape']], does: 'Close the panel, menu or dialog' },
  { keys: [['s']], does: 'Change the focused ticket’s status', changes: true },
  { keys: [['a']], does: 'Assign the focused ticket', changes: true },
  { keys: [['p']], does: 'Change its priority', changes: true },
  { keys: [['n']], does: 'What needs you', view: 'needs' },
  { keys: [['g', 'b']], does: 'Go to the board', view: 'board' },
  { keys: [['g', 'l']], does: 'Go to the backlog', view: 'backlog' },
  { keys: [['g', 's']], does: 'Go to the sprint', view: 'sprint' },
  { keys: [['g', 'g']], does: 'Go to the graph', view: 'graph' },
  { keys: [['g', 'r']], does: 'Go to the review queue', view: 'review' },
  { keys: [['g', 'u']], does: 'Go to the agents', view: 'agents' },
  { keys: [['g', 'a']], does: 'Go to activity', view: 'activity' },
  { keys: [['g', 'p']], does: 'Go to the project', view: 'project' },
  { keys: [['g', 'o']], does: 'Go to the plan', view: 'plan' },
  { keys: [['g', 'i']], does: 'Edit the brief', view: 'idea' },
  { keys: [['g', 'd']], does: 'Go to the docs', view: 'docs' },
  { keys: [['g', 'n']], does: 'Go to insights', view: 'insights' },
  { keys: [['g', 'm']], does: 'Go to the brain', view: 'brain' },
  { keys: [['g', ',']], does: 'Go to settings', view: 'settings' },
  { keys: [['g', 'h']], does: 'Go home', view: 'home' },
  {
    keys: [
      ['Ctrl', 'S'],
      ['⌘', 'S'],
    ],
    does: 'Save the brief, while editing it',
    changes: true,
    view: 'idea',
  },
  { keys: [['Space']], does: 'Pick up the focused card, then drop it', changes: true },
  { keys: [['←'], ['→']], does: 'Carry a picked-up card to another column', changes: true },
  { keys: [['?']], does: 'Show these shortcuts' },
];

/**
 * The shortcuts this page answers to: none for a view it does not have, and none that
 * changes the board when the board cannot be changed, so the sheet lists only keys that work.
 */
export function shortcutsFor(views: readonly ViewName[], changes: boolean): Shortcut[] {
  return SHORTCUTS.filter(
    (shortcut) =>
      (changes || shortcut.changes !== true) &&
      (shortcut.view === undefined || views.includes(shortcut.view)),
  );
}
