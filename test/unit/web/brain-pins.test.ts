import { describe, expect, it } from 'vitest';
import { CENTRE } from '../../../web/views/brain/facts.js';
import { applyPins, type Body, type Layout, toward } from '../../../web/views/brain/force.js';
import {
  DEFAULT_SETTINGS,
  isDefault,
  MOST_PINS,
  pinned,
  settingsFrom,
} from '../../../web/views/brain/settings.js';

function body(id: string, x: number, y: number): Body {
  return { id, x, y, vx: 1, vy: 1, fixed: id === CENTRE, r: 4 };
}

function layout(...bodies: Body[]): Layout {
  return {
    bodies,
    byId: new Map(bodies.map((each) => [each.id, each])),
    links: [],
    alpha: 1,
    forces: DEFAULT_SETTINGS.forces,
  };
}

describe('pins', () => {
  it('holds a pinned note where it was pinned, and never the centre', () => {
    const lay = layout(body(CENTRE, 0, 0), body('a.md', 5, 5), body('b.md', 9, 9));
    applyPins(lay, { 'a.md': { x: 40, y: -3 }, [CENTRE]: { x: 99, y: 99 } });
    expect(lay.byId.get('a.md')).toMatchObject({ x: 40, y: -3, vx: 0, vy: 0, fixed: true });
    expect(lay.byId.get('b.md')).toMatchObject({ x: 9, y: 9, fixed: false });
    expect(lay.byId.get(CENTRE)).toMatchObject({ x: 0, y: 0 });
  });

  it('pins and lets go, keeping no more than the most', () => {
    const one = pinned({}, 'a.md', { x: 1.234, y: 5.678 });
    expect(one).toEqual({ 'a.md': { x: 1.2, y: 5.7 } });
    expect(pinned(one, 'a.md', undefined)).toEqual({});
    let many = {};
    for (let index = 0; index <= MOST_PINS; index += 1) {
      many = pinned(many, `n${index}.md`, { x: index, y: 0 });
    }
    expect(Object.keys(many)).toHaveLength(MOST_PINS);
    expect(Object.keys(many)).not.toContain('n0.md');
    expect(Object.keys(many)).toContain(`n${MOST_PINS}.md`);
  });

  it('reads back only sound pins, and the defaults have none', () => {
    const read = settingsFrom(
      JSON.stringify({
        pins: {
          'a.md': { x: 3, y: 4 },
          'b.md': { x: 'far', y: 1 },
          'c.md': { x: 1e12, y: -1e12 },
          'd.md': null,
        },
      }),
    );
    expect(read.pins).toEqual({ 'a.md': { x: 3, y: 4 }, 'c.md': { x: 100_000, y: -100_000 } });
    expect(settingsFrom(null).pins).toEqual({});
    expect(isDefault({ ...DEFAULT_SETTINGS, pins: { 'a.md': { x: 0, y: 0 } } })).toBe(false);
  });
});

describe('walking the graph by arrow key', () => {
  const lay = layout(
    body('here.md', 0, 0),
    body('right.md', 10, 1),
    body('up.md', 0, -10),
    body('far-up.md', 1, -30),
    body('down-left.md', -6, 6),
    body('loose.md', -10, 0),
  );
  const near = new Map([['here.md', new Set(['right.md', 'up.md', 'far-up.md', 'down-left.md'])]]);

  it('takes the neighbour that lies most that way', () => {
    expect(toward(lay, near, 'here.md', 1, 0)).toBe('right.md');
    expect(toward(lay, near, 'here.md', 0, -1)).toBe('up.md');
    expect(toward(lay, near, 'here.md', 0, 1)).toBe('down-left.md');
  });

  it('takes none when no neighbour lies that way, and never a note it is not linked to', () => {
    expect(toward(lay, near, 'here.md', -1, 0)).toBe('down-left.md');
    expect(toward(lay, near, 'right.md', -1, 0)).toBeUndefined();
    expect(toward(lay, near, 'missing.md', 1, 0)).toBeUndefined();
  });
});
