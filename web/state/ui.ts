/**
 * What the page holds about itself rather than the board: which ticket has the keyboard's
 * attention, and which overlay is open. One per page, given through context like the store.
 */
import { type Signal, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { Theme } from '../lib/theme.js';

/** One thing to choose in a picker or the palette. */
export interface Choice {
  id: string;
  label: string;
  /** What the choice is found by besides its label, such as a ticket's id. */
  keywords?: string;
  group?: string;
  icon?: ComponentChildren;
  hint?: string;
  /** Marked as the current value. */
  current?: boolean;
  run(): void;
}

export interface PickerRequest {
  title: string;
  placeholder: string;
  choices: Choice[];
}

export interface NewTicket {
  status?: 'backlog' | 'todo';
  sprint?: string;
}

export interface Ui {
  /** The ticket the keyboard is on, for `s`, `a`, `p` and Enter. */
  focused: Signal<string | undefined>;
  palette: Signal<boolean>;
  shortcuts: Signal<boolean>;
  picker: Signal<PickerRequest | undefined>;
  creating: Signal<NewTicket | undefined>;
  /** The views as a sheet, on a phone. */
  nav: Signal<boolean>;
  /** Asks the current view's filter for the keyboard, for `/`. */
  filterFocus: Signal<number>;
  /** Light, dark, or as the system says; kept on this browser. */
  theme: Signal<Theme>;
  /**
   * Text being typed into a card, by ticket, so it outlives the card moving to another
   * column or lane while the person writes.
   */
  drafts: Map<string, string>;
  /**
   * A reason typed on a ticket's page, sent as `why` with the next change to its sprint,
   * points or priority, then cleared.
   */
  why: Signal<{ id: string; text: string } | undefined>;
}

export function createUi(theme: Theme = 'system'): Ui {
  return {
    focused: signal(undefined),
    palette: signal(false),
    shortcuts: signal(false),
    picker: signal(undefined),
    creating: signal(undefined),
    nav: signal(false),
    filterFocus: signal(0),
    theme: signal(theme),
    drafts: new Map(),
    why: signal(undefined),
  };
}
