/**
 * The graph's settings, as Obsidian's graph has them (D-170): what it filters out, how it is
 * drawn and how its forces pull. Each viewer keeps their own in the browser; what is read back
 * is held to the ranges here, so a stored value from an older page or a hand edit can never
 * draw a broken graph. Pure, so it is tested without a page.
 */
import { type GraphFilters, SHOW_EVERYTHING } from './facts.js';
import { FORCE_RANGES, FORCES, type Forces } from './force.js';

export interface Display {
  /** An arrow on each line, at the note it points to. */
  arrows: boolean;
  /** The zoom at which names come in; lower names more notes sooner. */
  textAt: number;
  /** How large the notes are drawn. */
  size: number;
  /** How thick the lines are drawn. */
  thickness: number;
}

export interface GraphSettings {
  filters: GraphFilters;
  display: Display;
  forces: Forces;
}

export const DISPLAY: Display = { arrows: false, textAt: 0.75, size: 1, thickness: 1 };

export const DISPLAY_RANGES: Record<
  Exclude<keyof Display, 'arrows'>,
  { min: number; max: number; step: number }
> = {
  textAt: { min: 0.2, max: 2, step: 0.05 },
  size: { min: 0.5, max: 2.5, step: 0.1 },
  thickness: { min: 0.5, max: 3, step: 0.1 },
};

export const DEFAULT_SETTINGS: GraphSettings = {
  filters: SHOW_EVERYTHING,
  display: DISPLAY,
  forces: FORCES,
};

/** Where a browser keeps a viewer's settings. */
export const SETTINGS_KEY = 'clara.brain.graph';

function within(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(range.max, Math.max(range.min, value))
    : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Settings read back from storage: each value kept when it is sound, the default when not. */
export function settingsFrom(stored: string | null | undefined): GraphSettings {
  let raw: unknown;
  try {
    raw = stored == null ? {} : JSON.parse(stored);
  } catch {
    raw = {};
  }
  const all = record(raw);
  const filters = record(all.filters);
  const display = record(all.display);
  const forces = record(all.forces);
  return {
    filters: {
      done: flag(filters.done, SHOW_EVERYTHING.done),
      orphans: flag(filters.orphans, SHOW_EVERYTHING.orphans),
      unwritten: flag(filters.unwritten, SHOW_EVERYTHING.unwritten),
    },
    display: {
      arrows: flag(display.arrows, DISPLAY.arrows),
      textAt: within(display.textAt, DISPLAY_RANGES.textAt, DISPLAY.textAt),
      size: within(display.size, DISPLAY_RANGES.size, DISPLAY.size),
      thickness: within(display.thickness, DISPLAY_RANGES.thickness, DISPLAY.thickness),
    },
    forces: {
      centre: within(forces.centre, FORCE_RANGES.centre, FORCES.centre),
      repel: within(forces.repel, FORCE_RANGES.repel, FORCES.repel),
      link: within(forces.link, FORCE_RANGES.link, FORCES.link),
      distance: within(forces.distance, FORCE_RANGES.distance, FORCES.distance),
    },
  };
}

/** Whether the settings are the ones a graph opens with. */
export function isDefault(settings: GraphSettings): boolean {
  return JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS);
}

/** A viewer's settings, or the defaults where the browser keeps none or refuses to. */
export function loadSettings(storage: Pick<Storage, 'getItem'> | undefined): GraphSettings {
  try {
    return settingsFrom(storage?.getItem(SETTINGS_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Keeps a viewer's settings; a browser that refuses loses nothing but the memory of them. */
export function saveSettings(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined,
  settings: GraphSettings,
): void {
  try {
    if (isDefault(settings)) storage?.removeItem(SETTINGS_KEY);
    else storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private windows and blocked storage: the settings last as long as the page.
  }
}
