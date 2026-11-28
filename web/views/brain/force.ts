/**
 * Where the graph's notes sit (D-165): a force layout, as Obsidian's graph moves. Notes push
 * each other apart, each link pulls its two notes together, a pull holds everything round the
 * middle, and the project stays at the centre. The push is worked out with a Barnes-Hut tree,
 * so a vault of thousands of notes steps quickly: a crowd far enough away pushes as one body at
 * its centre. Pure and stepped by the caller, so it is tested without a page and settles at
 * once when motion is reduced.
 */
import type { BrainGraph } from './facts.js';
import { CENTRE } from './facts.js';

export interface Body {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Held in place: the centre always, a note while it is dragged. */
  fixed: boolean;
  /** Its radius, from how many lines meet it. */
  r: number;
}

/** The four forces the graph's settings turn, as Obsidian's do. */
export interface Forces {
  /** How hard everything is held round the middle. */
  centre: number;
  /** How hard notes push each other apart. */
  repel: number;
  /** How hard a link pulls its notes together. */
  link: number;
  /** How long a link would like to be. */
  distance: number;
}

/** The forces a graph opens with, and the range each setting moves in. */
export const FORCES: Forces = { centre: 0.02, repel: 900, link: 0.12, distance: 52 };
export const FORCE_RANGES: Record<keyof Forces, { min: number; max: number; step: number }> = {
  centre: { min: 0, max: 0.08, step: 0.002 },
  repel: { min: 100, max: 3000, step: 50 },
  link: { min: 0.01, max: 0.4, step: 0.01 },
  distance: { min: 16, max: 200, step: 2 },
};

export interface Layout {
  bodies: Body[];
  byId: Map<string, Body>;
  links: [Body, Body][];
  /** How much is still moving; the layout stops stepping below `REST`. */
  alpha: number;
  forces: Forces;
}

export const REST = 0.004;
const DECAY = 0.0228;
const DAMP = 0.58;
/** Beyond this, two notes no longer push each other: a crowd far away does not shake a note. */
const REACH = 600;
/** How far a crowd must be, for its size, to push as one body. */
export const THETA = 0.9;

/** The furthest a note moves in one step. */
const FASTEST = 80;
/** The room kept between two notes' edges. */
const GAP = 2;

/** A note's radius: hubs clearly larger, as Obsidian sizes a note by its links. */
export function radiusOf(degree: number, centre = false, size = 1): number {
  const r = Math.min(20, 2.5 + Math.sqrt(degree) * 1.6) * size;
  return centre ? Math.max(12, r) : r;
}

/**
 * A new layout. Notes start in a small spiral round the centre, in a fixed order, so the same
 * vault opens the same way and the first frames burst outward from the project. A note that
 * was already placed keeps its place.
 */
export function layoutOf(
  graph: BrainGraph,
  before: Layout | undefined = undefined,
  forces: Forces = before?.forces ?? FORCES,
  size = 1,
): Layout {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const bodies = graph.nodes.map((node, index): Body => {
    const old = before?.byId.get(node.id);
    const centre = node.id === CENTRE;
    const r = radiusOf(node.degree, centre, size);
    if (old !== undefined) return { ...old, r, fixed: centre };
    const angle = index * golden;
    const spread = 6 + Math.sqrt(index) * 3;
    return {
      id: node.id,
      x: centre ? 0 : Math.cos(angle) * spread,
      y: centre ? 0 : Math.sin(angle) * spread,
      vx: 0,
      vy: 0,
      fixed: centre,
      r,
    };
  });
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const links: [Body, Body][] = [];
  for (const edge of graph.edges) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (a !== undefined && b !== undefined) links.push([a, b]);
  }
  return { bodies, byId, links, alpha: before === undefined ? 1 : 0.5, forces: { ...forces } };
}

/** A square of the Barnes-Hut tree: the notes in it, how many, and where their middle is. */
interface Cell {
  x: number;
  y: number;
  size: number;
  mass: number;
  cx: number;
  cy: number;
  /** The notes of a leaf, by index; several only where they sit on one spot. */
  items?: number[];
  kids?: (Cell | undefined)[];
}

const DEEPEST = 24;

function treeOf(bodies: readonly Body[]): Cell | undefined {
  if (bodies.length === 0) return undefined;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const body of bodies) {
    minX = Math.min(minX, body.x);
    minY = Math.min(minY, body.y);
    maxX = Math.max(maxX, body.x);
    maxY = Math.max(maxY, body.y);
  }
  const size = Math.max(maxX - minX, maxY - minY, 1) * 1.0001;
  const root: Cell = { x: minX, y: minY, size, mass: 0, cx: 0, cy: 0 };
  const insert = (cell: Cell, index: number, depth: number) => {
    const body = bodies[index] as Body;
    cell.cx = (cell.cx * cell.mass + body.x) / (cell.mass + 1);
    cell.cy = (cell.cy * cell.mass + body.y) / (cell.mass + 1);
    cell.mass += 1;
    if (cell.kids === undefined) {
      if (cell.items === undefined) {
        cell.items = [index];
        return;
      }
      const first = bodies[cell.items[0] as number] as Body;
      if (depth >= DEEPEST || (first.x === body.x && first.y === body.y)) {
        cell.items.push(index);
        return;
      }
      const held = cell.items;
      cell.items = undefined;
      cell.kids = [undefined, undefined, undefined, undefined];
      for (const each of held) place(cell, each, depth);
    }
    place(cell, index, depth);
  };
  const place = (cell: Cell, index: number, depth: number) => {
    const body = bodies[index] as Body;
    const half = cell.size / 2;
    const right = body.x >= cell.x + half ? 1 : 0;
    const below = body.y >= cell.y + half ? 1 : 0;
    const kids = cell.kids as (Cell | undefined)[];
    const slot = right + below * 2;
    let kid = kids[slot];
    if (kid === undefined) {
      kid = {
        x: cell.x + right * half,
        y: cell.y + below * half,
        size: half,
        mass: 0,
        cx: 0,
        cy: 0,
      };
      kids[slot] = kid;
    }
    insert(kid, index, depth + 1);
  };
  for (let index = 0; index < bodies.length; index++) insert(root, index, 0);
  return root;
}

/**
 * How hard every other note pushes each note, as `[fx0, fy0, fx1, fy1, …]`: a crowd seen at
 * less than `theta` of its distance pushes as one body. `theta` 0 is the exact sum.
 */
export function pushes(bodies: readonly Body[], strength: number, theta = THETA): Float64Array {
  const out = new Float64Array(bodies.length * 2);
  const root = treeOf(bodies);
  if (root === undefined) return out;
  const reach2 = REACH * REACH;
  const theta2 = theta * theta;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i] as Body;
    let fx = 0;
    let fy = 0;
    const stack: Cell[] = [root];
    while (stack.length > 0) {
      const cell = stack.pop() as Cell;
      const dx = cell.cx - a.x;
      const dy = cell.cy - a.y;
      const d2 = dx * dx + dy * dy;
      if (cell.items !== undefined) {
        for (const j of cell.items) {
          if (j === i) continue;
          const b = bodies[j] as Body;
          let ex = b.x - a.x;
          let ey = b.y - a.y;
          let e2 = ex * ex + ey * ey;
          if (e2 > reach2) continue;
          if (e2 < 0.01) {
            // Two notes on one spot: part them in a fixed direction, so the layout stays the same.
            const lo = Math.min(i, j);
            const hi = Math.max(i, j);
            const sign = i < j ? 1 : -1;
            ex = (((lo * 7 + hi * 13) % 11) / 11 - 0.5) * sign;
            ey = (((lo * 5 + hi * 3) % 7) / 7 - 0.5) * sign;
            e2 = ex * ex + ey * ey + 0.01;
          }
          fx -= (ex * strength) / e2;
          fy -= (ey * strength) / e2;
        }
        continue;
      }
      // How near and how far the cell's square comes, so a crowd the reach cuts through is
      // opened rather than counted whole or not at all.
      const nx = Math.max(cell.x - a.x, 0, a.x - cell.x - cell.size);
      const ny = Math.max(cell.y - a.y, 0, a.y - cell.y - cell.size);
      if (nx * nx + ny * ny > reach2) continue;
      const far =
        Math.max(Math.abs(cell.x - a.x), Math.abs(cell.x + cell.size - a.x)) ** 2 +
        Math.max(Math.abs(cell.y - a.y), Math.abs(cell.y + cell.size - a.y)) ** 2;
      if (far <= reach2 && cell.size * cell.size < theta2 * d2) {
        fx -= (dx * strength * cell.mass) / d2;
        fy -= (dy * strength * cell.mass) / d2;
        continue;
      }
      for (const kid of cell.kids ?? []) if (kid !== undefined) stack.push(kid);
    }
    out[i * 2] = fx;
    out[i * 2 + 1] = fy;
  }
  return out;
}

/** Parts notes that overlap, through a grid of the largest note's size, so it costs little. */
export function collide(bodies: readonly Body[], strength = 0.5): void {
  let biggest = 0;
  for (const body of bodies) biggest = Math.max(biggest, body.r);
  const cell = biggest * 2 + GAP;
  const grid = new Map<string, number[]>();
  const key = (gx: number, gy: number) => `${gx},${gy}`;
  for (const [index, body] of bodies.entries()) {
    const at = key(Math.floor(body.x / cell), Math.floor(body.y / cell));
    const list = grid.get(at);
    if (list === undefined) grid.set(at, [index]);
    else list.push(index);
  }
  for (const [i, a] of bodies.entries()) {
    const gx = Math.floor(a.x / cell);
    const gy = Math.floor(a.y / cell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (const j of grid.get(key(gx + ox, gy + oy)) ?? []) {
          if (j <= i) continue;
          const b = bodies[j] as Body;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const want = a.r + b.r + GAP;
          const d2 = dx * dx + dy * dy;
          if (d2 >= want * want || d2 === 0) continue;
          if (a.fixed && b.fixed) continue;
          const d = Math.sqrt(d2);
          const move = ((want - d) / d) * strength;
          // A note held in place stays; the other moves the whole way.
          const wa = a.fixed ? 0 : b.fixed ? 1 : 0.5;
          const wb = b.fixed ? 0 : a.fixed ? 1 : 0.5;
          a.x -= dx * move * wa;
          a.y -= dy * move * wa;
          b.x += dx * move * wb;
          b.y += dy * move * wb;
        }
      }
    }
  }
}

/** One step of the layout. */
export function step(layout: Layout): void {
  const { bodies, links, forces } = layout;
  const alpha = layout.alpha;
  const push = pushes(bodies, forces.repel * alpha);
  for (const [index, body] of bodies.entries()) {
    body.vx += push[index * 2] as number;
    body.vy += push[index * 2 + 1] as number;
  }
  // As d3's links: each line pulls as hard as its less linked end can bear, and the end with
  // fewer lines moves the more, so a hub of a hundred lines is not pulled a hundred times over.
  const degree = new Map<Body, number>();
  for (const [a, b] of links) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  for (const [a, b] of links) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const want = forces.distance + a.r + b.r;
    const da = degree.get(a) ?? 1;
    const db = degree.get(b) ?? 1;
    const k = ((d - want) / d) * (forces.link / Math.min(da, db)) * alpha;
    const toB = da / (da + db);
    a.vx += dx * k * (1 - toB);
    a.vy += dy * k * (1 - toB);
    b.vx -= dx * k * toB;
    b.vy -= dy * k * toB;
  }
  for (const body of bodies) {
    if (body.fixed) {
      body.vx = 0;
      body.vy = 0;
      continue;
    }
    body.vx = (body.vx - body.x * forces.centre * alpha) * DAMP;
    body.vy = (body.vy - body.y * forces.centre * alpha) * DAMP;
    // However the forces add up, no note jumps further than this in one step.
    const speed = Math.hypot(body.vx, body.vy);
    if (speed > FASTEST) {
      body.vx *= FASTEST / speed;
      body.vy *= FASTEST / speed;
    }
    body.x += body.vx;
    body.y += body.vy;
  }
  collide(bodies, Math.min(1, alpha * 4));
  layout.alpha = Math.max(0, alpha - alpha * DECAY);
}

/** Steps until the layout rests, or `most` steps. */
export function settle(layout: Layout, most = 400): void {
  for (let i = 0; i < most && layout.alpha > REST; i++) step(layout);
}

/** Wakes the layout, as a drag or a new note does, without starting it over. */
export function wake(layout: Layout, alpha = 0.3): void {
  layout.alpha = Math.max(layout.alpha, alpha);
}

/** The note under a point, the nearest within its radius and a little more. */
export function bodyAt(layout: Layout, x: number, y: number, slack = 4): Body | undefined {
  let best: Body | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const body of layout.bodies) {
    const d = Math.hypot(body.x - x, body.y - y);
    if (d <= body.r + slack && d < bestD) {
      best = body;
      bestD = d;
    }
  }
  return best;
}

/** Where a person pinned a note, by its id. */
export type Pins = Readonly<Record<string, { x: number; y: number }>>;

/** Holds each pinned note where it was pinned; the rest stay free to move. */
export function applyPins(layout: Layout, pins: Pins): void {
  for (const body of layout.bodies) {
    if (body.id === CENTRE) continue;
    const pin = pins[body.id];
    if (pin === undefined) continue;
    body.x = pin.x;
    body.y = pin.y;
    body.vx = 0;
    body.vy = 0;
    body.fixed = true;
  }
}

/**
 * The neighbour of `from` that lies most in the direction (dx, dy), as an arrow key walks the
 * graph; none when no neighbour lies that way. A neighbour square to the direction is not taken.
 */
export function toward(
  layout: Layout,
  near: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
  dx: number,
  dy: number,
): string | undefined {
  const start = layout.byId.get(from);
  if (start === undefined) return undefined;
  let best: string | undefined;
  let bestScore = 0;
  for (const id of near.get(from) ?? []) {
    const body = layout.byId.get(id);
    if (body === undefined) continue;
    const ox = body.x - start.x;
    const oy = body.y - start.y;
    const length = Math.hypot(ox, oy);
    if (length === 0) continue;
    const along = (ox * dx + oy * dy) / length;
    // Straight ahead counts most, and a note far off counts a little less than a near one.
    const score = along - length * 0.002;
    if (along > 0.3 && (best === undefined || score > bestScore)) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

/** The box around every note, for fitting the graph to the canvas. */
export function boundsOf(layout: Layout): { x: number; y: number; w: number; h: number } {
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  for (const body of layout.bodies) {
    minX = Math.min(minX, body.x - body.r);
    minY = Math.min(minY, body.y - body.r);
    maxX = Math.max(maxX, body.x + body.r);
    maxY = Math.max(maxY, body.y + body.r);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * How many steps to lay a new graph out before its first frame. A small graph is laid out to
 * rest, so only its burst from the centre moves and the view is fitted once; a large one gets
 * as many steps as stay quick (a step costs about n log n) and settles on screen.
 */
export function warmSteps(notes: number): number {
  const n = Math.max(2, notes);
  return Math.max(20, Math.min(320, Math.floor(3_000_000 / (n * Math.log2(n)))));
}

/** A name's box, in the graph's units, and how much it matters. */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rank: number;
}

/**
 * Which names to draw so that none covers another: the ones that matter most first, each kept
 * only when its box, with `gap` around it, meets no box already kept, as a map names a town
 * only where there is room.
 */
export function placeLabels(boxes: readonly LabelBox[], gap = 0): Set<string> {
  const kept: LabelBox[] = [];
  const placed = new Set<string>();
  const order = [...boxes].sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  for (const box of order) {
    const clear = kept.every(
      (other) =>
        box.x + box.w + gap <= other.x ||
        other.x + other.w + gap <= box.x ||
        box.y + box.h + gap <= other.y ||
        other.y + other.h + gap <= box.y,
    );
    if (!clear) continue;
    kept.push(box);
    placed.add(box.id);
  }
  return placed;
}
