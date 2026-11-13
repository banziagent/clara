/**
 * The page's keyboard (docs/DESIGN.md, "Keyboard"). Single keys act only when no text field
 * has the keyboard, so typing a ticket's title never moves a card; `Ctrl K` and `⌘ K` work
 * from anywhere. Moving between cards and picking one up belong to the board, which has the
 * cards in hand; everything that works from any view is here.
 */
import { openPicker, type PickerKind } from '../state/actions.js';
import type { Clara } from '../state/context.js';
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
  u: 'runs',
  a: 'activity',
  i: 'idea',
  d: 'docs',
  n: 'insights',
  ',': 'settings',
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

    const kind = PICKER_KEYS[event.key];
    if (kind !== undefined) {
      const id = router.route.value.ticket ?? ui.focused.value;
      if (id !== undefined && openPicker(clara, kind, id)) event.preventDefault();
      return;
    }
    switch (event.key) {
      case 'g':
        sequence = now();
        return;
      case 'c':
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

/** Every shortcut, for the `?` sheet; the same table as docs/DESIGN.md. */
export const SHORTCUTS: readonly { keys: string[][]; does: string }[] = [
  {
    keys: [
      ['Ctrl', 'K'],
      ['⌘', 'K'],
    ],
    does: 'Open the command palette',
  },
  { keys: [['c']], does: 'Add a ticket' },
  { keys: [['/']], does: 'Filter the view' },
  { keys: [['j'], ['k'], ['↑'], ['↓']], does: 'Move between cards or rows' },
  { keys: [['Enter']], does: 'Open the focused ticket' },
  { keys: [['Escape']], does: 'Close the panel, menu or dialog' },
  { keys: [['s']], does: 'Change the focused ticket’s status' },
  { keys: [['a']], does: 'Assign the focused ticket' },
  { keys: [['p']], does: 'Change its priority' },
  { keys: [['n']], does: 'What needs you' },
  { keys: [['g', 'b']], does: 'Go to the board' },
  { keys: [['g', 'l']], does: 'Go to the backlog' },
  { keys: [['g', 's']], does: 'Go to the sprint' },
  { keys: [['g', 'g']], does: 'Go to the graph' },
  { keys: [['g', 'r']], does: 'Go to the review queue' },
  { keys: [['g', 'u']], does: 'Go to the runs' },
  { keys: [['g', 'a']], does: 'Go to activity' },
  { keys: [['g', 'i']], does: 'Go to the idea' },
  { keys: [['g', 'd']], does: 'Go to the docs' },
  { keys: [['g', 'n']], does: 'Go to insights' },
  { keys: [['g', ',']], does: 'Go to settings' },
  {
    keys: [
      ['Ctrl', 'S'],
      ['⌘', 'S'],
    ],
    does: 'Save the idea, on the idea view',
  },
  { keys: [['Space']], does: 'Pick up the focused card, then drop it' },
  { keys: [['←'], ['→']], does: 'Carry a picked-up card to another column' },
  { keys: [['?']], does: 'Show these shortcuts' },
];
