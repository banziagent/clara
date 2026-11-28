/**
 * The graph's settings, as Obsidian's graph has them (D-170): what it filters out, how it is
 * drawn and how its forces pull. Each viewer keeps their own in the browser; what is read back
 * is held to the ranges here, so a stored value from an older page or a hand edit can never
 * draw a broken graph. Pure, so it is tested without a page.
 */
import { type GraphFilters, SHOW_EVERYTHING } from './facts.js';
import { FORCE_RANGES, FORCES, type Forces, type Pins } from './force.js';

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
  /** The notes a person pinned with a double-click, where they pinned them. */
  pins: Pins;
}

/** The most pins kept, so a stored value can never grow without end. */
export const MOST_PINS = 300;
/** How far from the centre a pin may sit. */
const PIN_REACH = 100_000;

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
  pins: {},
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

/** Pins read back: each one a sound place, and no more than `MOST_PINS` of them. */
function pinsFrom(value: unknown): Pins {
  const pins: Record<string, { x: number; y: number }> = {};
  const reach = { min: -PIN_REACH, max: PIN_REACH };
  for (const [id, raw] of Object.entries(record(value)).slice(0, MOST_PINS)) {
    const at = record(raw);
    if (id.length > 500 || typeof at.x !== 'number' || typeof at.y !== 'number') continue;
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
    pins[id] = { x: within(at.x, reach, 0), y: within(at.y, reach, 0) };
  }
  return pins;
}

/** The pins with one note pinned at a place, or let go when the place is undefined. */
export function pinned(pins: Pins, id: string, at: { x: number; y: number } | undefined): Pins {
  const { [id]: _was, ...rest } = pins;
  if (at === undefined) return rest;
  const next = { ...rest, [id]: { x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10 } };
  const ids = Object.keys(next);
  // The oldest pin gives way to a new one past the most kept.
  return ids.length > MOST_PINS
    ? pinsFrom(Object.fromEntries(ids.slice(-MOST_PINS).map((key) => [key, next[key]])))
    : next;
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
    pins: pinsFrom(all.pins),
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
