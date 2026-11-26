/**
 * Where the graph's notes sit (D-165): a small force layout, as Obsidian's graph moves. Notes
 * push each other apart, each link pulls its two notes together, a light pull holds everything
 * near the middle, and the project stays at the centre. Pure and stepped by the caller, so it
 * is tested without a page and settles at once when motion is reduced.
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

export interface Layout {
  bodies: Body[];
  byId: Map<string, Body>;
  links: [Body, Body][];
  /** How much is still moving; the layout stops stepping below `REST`. */
  alpha: number;
}

export const REST = 0.004;
const DECAY = 0.0228;
const LINK = 52;
const PUSH = 900;
const PULL = 0.012;
const DAMP = 0.58;
/** Beyond this, two notes no longer push each other: a crowd far away does not shake a note. */
const REACH = 420;

export function radiusOf(degree: number, centre = false): number {
  if (centre) return 11;
  return Math.min(10, 3.2 + Math.sqrt(degree) * 1.25);
}

/**
 * A new layout. Notes start in a small ring around the centre, in a fixed order, so the same
 * vault opens the same way and the first frames burst outward from the project. A note that
 * was already placed keeps its place.
 */
export function layoutOf(graph: BrainGraph, before: Layout | undefined = undefined): Layout {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const bodies = graph.nodes.map((node, index): Body => {
    const old = before?.byId.get(node.id);
    const centre = node.id === CENTRE;
    if (old !== undefined) return { ...old, r: radiusOf(node.degree, centre), fixed: centre };
    const angle = index * golden;
    const spread = 6 + Math.sqrt(index) * 3;
    return {
      id: node.id,
      x: centre ? 0 : Math.cos(angle) * spread,
      y: centre ? 0 : Math.sin(angle) * spread,
      vx: 0,
      vy: 0,
      fixed: centre,
      r: radiusOf(node.degree, centre),
    };
  });
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const links: [Body, Body][] = [];
  for (const edge of graph.edges) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (a !== undefined && b !== undefined) links.push([a, b]);
  }
  return { bodies, byId, links, alpha: before === undefined ? 1 : 0.5 };
}

/** One step of the layout. */
export function step(layout: Layout): void {
  const { bodies, links } = layout;
  const alpha = layout.alpha;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i] as Body;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j] as Body;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 > REACH * REACH) continue;
      if (d2 < 0.01) {
        // Two notes on one spot: part them in a fixed direction, so the layout stays the same.
        dx = ((i * 7 + j * 13) % 11) / 11 - 0.5;
        dy = ((i * 5 + j * 3) % 7) / 7 - 0.5;
        d2 = dx * dx + dy * dy + 0.01;
      }
      const force = (PUSH * alpha) / d2;
      const fx = dx * force;
      const fy = dy * force;
      a.vx -= fx;
      a.vy -= fy;
      b.vx += fx;
      b.vy += fy;
    }
  }
  for (const [a, b] of links) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const want = LINK + a.r + b.r;
    const k = ((d - want) / d) * 0.12 * alpha;
    a.vx += dx * k;
    a.vy += dy * k;
    b.vx -= dx * k;
    b.vy -= dy * k;
  }
  for (const body of bodies) {
    if (body.fixed) {
      body.vx = 0;
      body.vy = 0;
      continue;
    }
    body.vx = (body.vx - body.x * PULL * alpha) * DAMP;
    body.vy = (body.vy - body.y * PULL * alpha) * DAMP;
    body.x += body.vx;
    body.y += body.vy;
  }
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
 * as many steps as stay quick (each step weighs every pair of notes) and settles on screen.
 */
export function warmSteps(notes: number): number {
  return Math.max(20, Math.min(320, Math.floor(30_000_000 / Math.max(1, notes * notes))));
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
