/** The page's keyboard: what each key does, and when a key is text rather than a shortcut. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  createKeys,
  GO_KEYS,
  isTyping,
  SEQUENCE_MS,
  SHORTCUTS,
  shortcutsFor,
} from '../../../web/shell/keys.js';
import { VIEWS, type ViewName } from '../../../web/state/router.js';
import { board, card, fakePage, flush, press } from './fakes.js';

let stop: (() => void) | undefined;
afterEach(() => stop?.());

function setup() {
  const page = fakePage(
    board([card('CLA-1'), card('CLA-2', { status: 'in_progress', assignee: 'agent:claude' })]),
  );
  stop = page.stop;
  let time = 0;
  const keys = createKeys(page.clara, {
    views: VIEWS,
    filtered: ['board', 'backlog'],
    now: () => time,
  });
  return {
    ...page,
    keys,
    wait: (ms: number) => {
      time += ms;
    },
  };
}

describe('isTyping', () => {
  it('treats text fields as typing and buttons, boxes and the page as not', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTyping({ tagName: 'INPUT' })).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTyping({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTyping({ tagName: 'SELECT' })).toBe(true);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTyping({ tagName: 'BUTTON' })).toBe(false);
    expect(isTyping({ tagName: 'BODY' })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('createKeys', () => {
  it('opens and closes the palette with Ctrl K or ⌘ K, even while typing', () => {
    const { clara, keys } = setup();
    const typing = { tagName: 'INPUT', type: 'text' };
    const first = press('k', { metaKey: true, target: typing });
    keys(first);
    expect(first.defaultPrevented).toBe(true);
    expect(clara.ui.palette.value).toBe(true);
    keys(press('K', { ctrlKey: true }));
    expect(clara.ui.palette.value).toBe(false);
  });

  it('goes to a view with g and a letter, only soon after g, and only to views it has', () => {
    const { clara, keys, hash, wait } = setup();
    for (const [key, view] of Object.entries(GO_KEYS)) {
      keys(press('g'));
      keys(press(key));
      expect(hash()).toBe(`#/${view}`);
    }
    const last = hash();
    keys(press('g'));
    wait(SEQUENCE_MS);
    keys(press('l'));
    expect(hash()).toBe(last);
    const fewer = createKeys(clara, { views: ['board'], filtered: [] });
    fewer(press('g'));
    fewer(press('l'));
    expect(hash()).toBe(last);
  });

  it('adds a ticket with c, shows the shortcuts with ?, and goes to what needs you with n', () => {
    const { clara, keys, hash } = setup();
    keys(press('c'));
    expect(clara.ui.creating.value).toEqual({});
    clara.ui.creating.value = undefined;
    keys(press('?'));
    expect(clara.ui.shortcuts.value).toBe(true);
    clara.ui.shortcuts.value = false;
    keys(press('n'));
    expect(hash()).toBe('#/needs');
  });

  it('focuses the filter with / only on a view that has one', () => {
    const { clara, keys } = setup();
    const slash = press('/');
    keys(slash);
    expect(clara.ui.filterFocus.value).toBe(1);
    expect(slash.defaultPrevented).toBe(true);
    clara.router.go({ view: 'activity', params: {} });
    const other = press('/');
    keys(other);
    expect(clara.ui.filterFocus.value).toBe(1);
    expect(other.defaultPrevented).toBe(false);
  });

  it('opens the status, assignee and priority pickers for the focused or open ticket', async () => {
    const { clara, keys } = setup();
    // Read through a function: TypeScript would narrow the signal to what the test last set.
    const picker = () => clara.ui.picker.value;
    await flush();
    keys(press('s'));
    expect(picker()).toBeUndefined();
    clara.ui.focused.value = 'CLA-1';
    keys(press('s'));
    expect(picker()?.title).toBe('Status of CLA-1');
    expect(picker()?.choices.find((c) => c.current)?.label).toBe('Todo');
    clara.ui.picker.value = undefined;
    clara.router.openTicket('CLA-2');
    keys(press('a'));
    expect(picker()?.title).toBe('Assign CLA-2');
    expect(picker()?.choices.find((c) => c.current)?.label).toBe('claude');
    clara.ui.picker.value = undefined;
    keys(press('p'));
    expect(picker()?.choices.find((c) => c.current)?.label).toBe('Medium (P2)');
    clara.ui.picker.value = undefined;
    clara.ui.focused.value = 'CLA-404';
    clara.router.closeTicket();
    const gone = press('s');
    keys(gone);
    expect(clara.ui.picker.value).toBeUndefined();
    expect(gone.defaultPrevented).toBe(false);
  });

  it('closes the open ticket with Escape, but not while typing in it', () => {
    const { clara, keys, hash } = setup();
    clara.router.go({ view: 'backlog', params: {} });
    clara.router.openTicket('CLA-1');
    keys(press('Escape', { target: { tagName: 'TEXTAREA' } }));
    expect(hash()).toBe('#/ticket/CLA-1');
    keys(press('Escape'));
    expect(hash()).toBe('#/backlog');
  });

  it('leaves letters alone while typing, with a modifier held, or under an open dialog', () => {
    const { clara, keys } = setup();
    keys(press('c', { target: { tagName: 'TEXTAREA' } }));
    keys(press('c', { altKey: true }));
    keys(press('c', { ctrlKey: true }));
    expect(clara.ui.creating.value).toBeUndefined();
    clara.ui.shortcuts.value = true;
    keys(press('c'));
    expect(clara.ui.creating.value).toBeUndefined();
    const handled = press('c');
    handled.defaultPrevented = true;
    clara.ui.shortcuts.value = false;
    keys(handled);
    expect(clara.ui.creating.value).toBeUndefined();
  });

  it('lists a shortcut for every key it handles', () => {
    const listed = SHORTCUTS.flatMap((s) => s.keys.map((k) => k.join(' ')));
    for (const key of ['c', '/', '?', 'n', 's', 'a', 'p', 'Escape', 'Enter'])
      expect(listed).toContain(key);
    for (const key of Object.keys(GO_KEYS)) expect(listed).toContain(`g ${key}`);
  });
});

/** The views a snapshot offers, as web/main.tsx passes them. */
const SNAPSHOT: readonly ViewName[] = [
  'board',
  'backlog',
  'sprint',
  'activity',
  'insights',
  'graph',
  'docs',
];

describe('createKeys on a snapshot', () => {
  function snapshot() {
    const page = fakePage(board([card('CLA-1')]), () => ({}), {
      readOnly: { at: '2026-11-19T09:30:00Z', commit: '8f0fa5a1c2' },
    });
    stop = page.stop;
    const keys = createKeys(page.clara, { views: SNAPSHOT, filtered: ['board', 'backlog'] });
    return { ...page, keys };
  }

  it('leaves c, s, a and p as plain letters, since each would change the board', async () => {
    const { clara, keys, calls } = snapshot();
    await flush();
    clara.ui.focused.value = 'CLA-1';
    for (const key of ['c', 's', 'a', 'p']) {
      const event = press(key);
      keys(event);
      expect(event.defaultPrevented).toBe(false);
    }
    clara.router.openTicket('CLA-1');
    keys(press('s'));
    expect(clara.ui.creating.value).toBeUndefined();
    expect(clara.ui.picker.value).toBeUndefined();
    expect(calls.filter((call) => call.name.startsWith('ticket.'))).toEqual([]);
  });

  it('still reads: ? shows the keys, / finds, and g goes only to the views offered', () => {
    const { clara, keys, hash } = snapshot();
    keys(press('?'));
    expect(clara.ui.shortcuts.value).toBe(true);
    clara.ui.shortcuts.value = false;
    const slash = press('/');
    keys(slash);
    expect(slash.defaultPrevented).toBe(true);
    keys(press('g'));
    keys(press('n'));
    expect(hash()).toBe('#/insights');
    for (const [key, view] of Object.entries(GO_KEYS)) {
      if (SNAPSHOT.includes(view)) continue;
      keys(press('g'));
      keys(press(key));
      expect(hash()).toBe('#/insights');
    }
    keys(press('n'));
    expect(hash()).toBe('#/insights');
  });
});

describe('shortcutsFor', () => {
  const listed = (shortcuts: readonly { keys: string[][] }[]) =>
    shortcuts.flatMap((s) => s.keys.map((k) => k.join(' ')));

  it('lists every shortcut on a page that has every view and can change the board', () => {
    expect(shortcutsFor(VIEWS, true)).toEqual([...SHORTCUTS]);
  });

  it('leaves out what changes the board, and keys for views a snapshot does not offer', () => {
    const keys = listed(shortcutsFor(SNAPSHOT, false));
    for (const key of ['c', 's', 'a', 'p', 'n']) expect(keys).not.toContain(key);
    for (const key of ['/', '?', 'Escape', 'Enter']) expect(keys).toContain(key);
    for (const [key, view] of Object.entries(GO_KEYS)) {
      if (SNAPSHOT.includes(view)) expect(keys).toContain(`g ${key}`);
      else expect(keys).not.toContain(`g ${key}`);
    }
    expect(shortcutsFor(SNAPSHOT, false).some((s) => s.changes === true)).toBe(false);
  });
});
