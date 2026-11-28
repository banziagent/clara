/**
 * The graph of the second brain, drawn on a canvas (D-165), as Obsidian draws its graph: every
 * note a dot sized by its links, the project at the centre, the notes bursting out from it when
 * the graph opens. Pointing at a note lights it, its lines and its neighbours, and dims the
 * rest, while small sparks run along its lines. Drag a note to pull the graph, drag the space
 * to move it, wheel to zoom, click a note to open it.
 *
 * The settings panel turns its forces, filters and how it is drawn (D-170); the same canvas
 * draws a note's local graph in the note's pane.
 *
 * With reduced motion the graph is laid out before it is drawn and nothing moves by itself.
 * The canvas is a picture to a screen reader; the file tree beside it is the way to every note
 * from the keyboard.
 */
import { useEffect, useRef } from 'preact/hooks';
import { FitIcon, MinusIcon, PlusIcon } from '../../icons.js';
import { reducedMotion } from '../board/flip.js';
import { type BrainGraph, CENTRE, type GraphNode, type Group, neighbours } from './facts.js';
import {
  applyPins,
  type Body,
  bodyAt,
  boundsOf,
  FORCES,
  type Forces,
  type LabelBox,
  type Layout,
  layoutOf,
  type Pins,
  placeLabels,
  REST,
  settle,
  step,
  toward,
  wake,
  warmSteps,
} from './force.js';
import { DISPLAY, type Display } from './settings.js';

/** The token each group is drawn in. */
const HUES: Record<Group, string> = {
  tickets: '--clara-agent-3',
  planning: '--clara-agent-1',
  people: '--clara-agent-6',
  knowledge: '--clara-agent-4',
  talk: '--clara-agent-2',
  tags: '--clara-warm',
  sources: '--clara-agent-5',
  code: '--clara-success',
  other: '--clara-text-3',
  ghost: '--clara-border-strong',
  project: '--clara-ink',
};

interface Palette {
  hue: Record<Group, string>;
  line: string;
  lit: string;
  text: string;
  quiet: string;
  ground: string;
  /** The middle of the stage, a shade lighter in light and darker in dark than its edge. */
  middle: string;
  font: string;
}

function paletteOf(element: Element): Palette {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim() || '#888';
  const hue = Object.fromEntries(
    Object.entries(HUES).map(([group, token]) => [group, read(token)]),
  ) as Record<Group, string>;
  return {
    hue,
    line: read('--clara-border-strong'),
    lit: read('--clara-text-2'),
    text: read('--clara-text'),
    quiet: read('--clara-text-3'),
    ground: read('--clara-canvas'),
    middle: read('--clara-surface'),
    font: read('--clara-font-sans'),
  };
}

interface View {
  k: number;
  x: number;
  y: number;
}

export interface GraphCanvasProps {
  graph: BrainGraph;
  /** The note open beside the graph. */
  selected: string | undefined;
  /** The notes a filter keeps; the others fade. None when nothing is filtered. */
  kept: ReadonlySet<string> | undefined;
  label: string;
  onOpen(node: GraphNode): void;
  /** How the graph is drawn and pulled; the defaults when none are given. */
  display?: Display;
  forces?: Forces;
  /** Changes to play the notes coming out of the centre again. */
  replay?: number;
  /** A small graph, as a note's local graph: no zoom buttons, and names while it holds few. */
  small?: boolean;
  /** The notes pinned in place; a double-click pins or lets go when `onPin` is given. */
  pins?: Pins;
  onPin?(id: string, at: { x: number; y: number } | undefined): void;
}

/** How long the notes take to come out of the centre when the graph opens. */
/** How many lines make a note a hub, named at every zoom. */
/** The smallest a note is drawn, in screen pixels. */
const SMALLEST = 2.2;
const HUB = 8;

/** A small graph with no more notes than this names them all. */
const FEW_TO_NAME = 30;
const ENTRANCE_MS = 900;
/** How long the view takes to glide to a note opened off the screen. */
const GLIDE_MS = 520;
/** A lit note names its neighbours only when there are few enough to read. */
const NAMED_NEAR = 12;
const NO_PINS: Pins = {};
/** How long a click waits for a second one, which pins the note instead of opening it. */
const DOUBLE_MS = 240;
/** The way each arrow key walks the graph, on the screen. */
const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

export function GraphCanvas({
  graph,
  selected,
  kept,
  label,
  onOpen,
  display = DISPLAY,
  forces = FORCES,
  replay = 0,
  small = false,
  pins = NO_PINS,
  onPin,
}: GraphCanvasProps) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // What the draw loop reads; kept in a ref so a new prop does not start the loop over.
  const live = useRef({ graph, selected, kept, onOpen, display, small, pins, onPin });
  live.current = { graph, selected, kept, onOpen, display, small, pins, onPin };
  const api = useRef<
    { zoom(by: number): void; fit(): void; redraw(): void; replay(): void } | undefined
  >(undefined);
  const layout = useRef<Layout | undefined>(undefined);
  const forcesRef = useRef(forces);
  forcesRef.current = forces;

  // A new graph keeps the places of the notes it shares with the old one.
  useEffect(() => {
    const before = layout.current;
    layout.current = layoutOf(graph, before, forcesRef.current, display.size);
    applyPins(layout.current, live.current.pins);
    const win = canvas.current?.ownerDocument.defaultView ?? undefined;
    // Laid out before the first frame: the notes burst out to their places and the view is
    // fitted once, instead of the view chasing a layout still moving.
    if (reducedMotion(win)) settle(layout.current);
    else if (before === undefined) settle(layout.current, warmSteps(graph.nodes.length));
    api.current?.redraw();
  }, [graph, display.size]);

  // A force turned in the settings: the graph wakes and moves to its new balance.
  useEffect(() => {
    const lay = layout.current;
    if (lay === undefined) return;
    const same = (Object.keys(forces) as (keyof Forces)[]).every(
      (key) => lay.forces[key] === forces[key],
    );
    if (same) return;
    lay.forces = { ...forces };
    const win = canvas.current?.ownerDocument.defaultView ?? undefined;
    if (reducedMotion(win)) {
      wake(lay, 0.5);
      settle(lay);
    } else wake(lay, 0.5);
    api.current?.redraw();
  }, [forces.centre, forces.repel, forces.link, forces.distance]);

  useEffect(() => {
    api.current?.redraw();
  }, [selected, kept, display.arrows, display.textAt, display.thickness]);

  // Pins changed elsewhere, as by the settings' reset: a note let go moves again.
  useEffect(() => {
    const lay = layout.current;
    if (lay === undefined) return;
    let loose = false;
    for (const body of lay.bodies) {
      if (body.id !== CENTRE && body.fixed && pins[body.id] === undefined) {
        body.fixed = false;
        loose = true;
      }
    }
    applyPins(lay, pins);
    if (loose) wake(lay, 0.2);
    api.current?.redraw();
  }, [pins]);

  useEffect(() => {
    if (replay > 0) api.current?.replay();
  }, [replay]);

  useEffect(() => {
    const element = canvas.current;
    const box = holder.current;
    if (element === null || box === null) return;
    const win = element.ownerDocument.defaultView as Window;
    const context = element.getContext('2d');
    if (context === null) return;
    const ctx = context;
    const still = reducedMotion(win);
    let palette = paletteOf(element);
    let width = 0;
    let height = 0;
    let ratio = 1;
    const view: View = { k: 1, x: 0, y: 0 };
    let fitted = false;
    let frame = 0;
    let hover: Body | undefined;
    let drag:
      | {
          body?: Body;
          startX: number;
          startY: number;
          viewX: number;
          viewY: number;
          moved: boolean;
          id: number;
        }
      | undefined;
    let opened = performance.now();
    let chosenWas = live.current.selected;
    let glide:
      | { fromX: number; fromY: number; toX: number; toY: number; start: number }
      | undefined;
    /** Where the view eases to: the fit, while the layout still moves or after Fit. */
    let aim: View | undefined;
    let near = neighbours(live.current.graph);
    let nearOf = live.current.graph;

    const toWorld = (px: number, py: number) => ({
      x: (px - width / 2 - view.x) / view.k,
      y: (py - height / 2 - view.y) / view.k,
    });

    const fitOf = (): View | undefined => {
      const lay = layout.current;
      if (lay === undefined || width === 0) return undefined;
      const bounds = boundsOf(lay);
      // Room for the zoom buttons above and the legend over the foot of the graph.
      const legend = box.parentElement?.querySelector('.brain-legend')?.getBoundingClientRect();
      // A small graph has no buttons or legend over it, so it fills its frame.
      const small = live.current.small;
      const top = small ? 16 : 56;
      const bottom = small ? 16 : (legend?.height ?? 0) + 40;
      const side = small ? 16 : 56;
      const k = Math.min(
        2.2,
        Math.max(0.05, Math.min((width - side * 2) / bounds.w, (height - top - bottom) / bounds.h)),
      );
      return {
        k,
        x: -(bounds.x + bounds.w / 2) * k,
        y: -(bounds.y + bounds.h / 2) * k + (top - bottom) / 2,
      };
    };

    /** Fits the graph: at once, or easing there. */
    const fitView = (now: boolean) => {
      const fit = fitOf();
      if (fit === undefined) return;
      if (now || still) {
        Object.assign(view, fit);
        aim = undefined;
      } else aim = fit;
    };

    const resize = () => {
      const rect = box.getBoundingClientRect();
      ratio = Math.min(2, win.devicePixelRatio || 1);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      if (!fitted) fitView(true);
      schedule();
    };

    const draw = (now: number) => {
      const lay = layout.current;
      if (lay === undefined) return;
      const { graph: current, selected: chosen, kept: keep, display: look } = live.current;
      if (nearOf !== current) {
        near = neighbours(current);
        nearOf = current;
      }
      const nodes = new Map(current.nodes.map((node) => [node.id, node]));
      const since = still ? ENTRANCE_MS : now - opened;
      const entering = since < ENTRANCE_MS;
      const grow = entering ? 1 - (1 - since / ENTRANCE_MS) ** 3 : 1;
      const focus = hover ?? (chosen === undefined ? undefined : lay.byId.get(chosen));
      const lit = focus === undefined ? undefined : (near.get(focus.id) ?? new Set<string>());
      const isLit = (id: string) => focus === undefined || id === focus.id || lit?.has(id) === true;
      const isKept = (id: string) => keep === undefined || id === CENTRE || keep.has(id);

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      // A soft light in the middle of the stage, falling off to its edge.
      const light = ctx.createRadialGradient(
        width / 2,
        height / 2,
        0,
        width / 2,
        height / 2,
        Math.hypot(width, height) / 2,
      );
      light.addColorStop(0, palette.middle);
      light.addColorStop(1, palette.ground);
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
      ctx.translate(width / 2 + view.x, height / 2 + view.y);
      ctx.scale(view.k, view.k);
      // Notes come out from the centre: each sits at its place times how far the burst has gone.
      const at = (body: Body) => ({ x: body.x * grow, y: body.y * grow });
      const thick = look.thickness;
      // Arrows once they are big enough to see, pointing at the note linked to.
      const arrows = look.arrows && view.k * thick > 0.45;
      const arrow = (
        into: CanvasPath,
        pa: { x: number; y: number },
        pb: { x: number; y: number },
        r: number,
      ) => {
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const d = Math.hypot(dx, dy);
        if (d < r * 2 + 4) return;
        const ux = dx / d;
        const uy = dy / d;
        const tipX = pb.x - ux * (r + 1.5 / view.k);
        const tipY = pb.y - uy * (r + 1.5 / view.k);
        const size = (4 + thick * 1.5) / view.k;
        into.moveTo(tipX, tipY);
        into.lineTo(tipX - ux * size - uy * size * 0.55, tipY - uy * size + ux * size * 0.55);
        into.lineTo(tipX - ux * size + uy * size * 0.55, tipY - uy * size - ux * size * 0.55);
        into.closePath();
      };

      // Lines: the quiet ones in two strokes, kept and faded; the lit ones one by one.
      ctx.lineCap = 'round';
      const quiet = new Path2D();
      const dim = new Path2D();
      const heads = new Path2D();
      const litLines: [Body, Body][] = [];
      for (const pair of lay.links) {
        const [a, b] = pair;
        const on = focus !== undefined && (a.id === focus.id || b.id === focus.id);
        if (on) {
          litLines.push(pair);
          continue;
        }
        const faded = focus !== undefined || !isKept(a.id) || !isKept(b.id);
        const pa = at(a);
        const pb = at(b);
        const path = faded ? dim : quiet;
        path.moveTo(pa.x, pa.y);
        path.lineTo(pb.x, pb.y);
        if (arrows && !faded) arrow(heads, pa, pb, b.r);
      }
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = thick / view.k;
      ctx.globalAlpha = 0.12 * grow;
      ctx.stroke(dim);
      ctx.globalAlpha = 0.6 * grow;
      ctx.stroke(quiet);
      if (arrows) {
        ctx.fillStyle = palette.line;
        ctx.fill(heads);
      }
      for (const [a, b] of litLines) {
        ctx.globalAlpha = 0.9 * grow;
        ctx.strokeStyle = palette.hue[nodes.get(focus?.id ?? '')?.group ?? 'other'];
        ctx.lineWidth = (1.6 * thick) / view.k;
        const pa = at(a);
        const pb = at(b);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
        if (arrows) {
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          arrow(ctx, pa, pb, b.r);
          ctx.fill();
        }
        // Sparks run out from the lit note along each of its lines.
        if (!still && focus !== undefined) {
          const from = a.id === focus.id ? pa : pb;
          const to = a.id === focus.id ? pb : pa;
          for (const offset of [0, 0.5]) {
            const t = (((now / 1400 + offset + (a.x + b.y) * 0.001) % 1) + 1) % 1;
            ctx.globalAlpha = Math.sin(t * Math.PI) * 0.95;
            ctx.fillStyle = ctx.strokeStyle;
            ctx.beginPath();
            ctx.arc(
              from.x + (to.x - from.x) * t,
              from.y + (to.y - from.y) * t,
              1.8 / Math.sqrt(view.k),
              0,
              Math.PI * 2,
            );
            ctx.fill();
          }
        }
      }

      // Notes.
      for (const [index, body] of lay.bodies.entries()) {
        const node = nodes.get(body.id);
        if (node === undefined) continue;
        const appear = entering ? Math.min(1, Math.max(0, (since - index * 4) / 300)) : 1;
        const faded = !isLit(body.id) || !isKept(body.id);
        const p = at(body);
        // However far out the view is, a note stays a dot a person can see and point at.
        const r =
          Math.max(body.r, SMALLEST / view.k) * (body === hover ? 1.35 : 1) * (0.4 + 0.6 * appear);
        ctx.globalAlpha = (faded ? 0.18 : 1) * appear;
        const colour = palette.hue[node.group];
        // A hub glows, so the notes most lines meet stand out as Obsidian's do.
        if (node.degree >= HUB && !faded && node.group !== 'ghost') {
          const halo = ctx.createRadialGradient(p.x, p.y, r * 0.6, p.x, p.y, r * 3.2);
          halo.addColorStop(0, colour);
          halo.addColorStop(1, 'transparent');
          ctx.globalAlpha = 0.28 * appear;
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = appear;
        }
        if (node.virtual === true) {
          // A page the board makes, not written yet: a ring in its colour round a pale middle.
          ctx.fillStyle = palette.middle;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = colour;
          ctx.lineWidth = Math.max(1.2, r * 0.32);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r - ctx.lineWidth / 2, 0, Math.PI * 2);
          ctx.stroke();
        } else if (node.group === 'ghost') {
          ctx.strokeStyle = palette.quiet;
          ctx.lineWidth = 1 / view.k;
          ctx.setLineDash([2 / view.k, 2 / view.k]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = colour;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          // A thin ring of the ground parts notes that touch.
          ctx.strokeStyle = palette.ground;
          ctx.lineWidth = 1 / view.k;
          ctx.stroke();
        }
        // A pinned note wears a dashed ring, so a person sees why it does not move.
        if (live.current.pins[body.id] !== undefined && body.id !== CENTRE) {
          ctx.globalAlpha = (faded ? 0.2 : 0.8) * appear;
          ctx.strokeStyle = palette.lit;
          ctx.lineWidth = 1 / view.k;
          ctx.setLineDash([2 / view.k, 2 / view.k]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 2 / view.k, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = appear;
        }
        // The open note breathes a ring; the centre wears one always.
        if (body.id === chosen || body.id === CENTRE) {
          const beat = still ? 0.5 : (Math.sin(now / 520) + 1) / 2;
          ctx.globalAlpha = (faded ? 0.15 : 0.35 + beat * 0.4) * appear;
          ctx.strokeStyle = colour;
          ctx.lineWidth = 1.5 / view.k;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 3 + beat * 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Names: the centre's always, a lit note's and its neighbours', the hubs', and the rest as
      // you zoom in; the ones that matter most first, and none drawn over another.
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      // A small graph names every note while it holds few; a crowd is named as you zoom in.
      const fade =
        live.current.small && lay.bodies.length <= FEW_TO_NAME
          ? 1
          : Math.min(1, Math.max(0, (view.k - look.textAt) / 0.6));
      const few = (lit?.size ?? 0) <= NAMED_NEAR;
      const names: { body: Body; words: string; show: number; strong: boolean; size: number }[] =
        [];
      const boxes: LabelBox[] = [];
      for (const body of lay.bodies) {
        const node = nodes.get(body.id);
        if (node === undefined || !isKept(body.id)) continue;
        const centre = body.id === CENTRE;
        const hub = node.degree >= HUB;
        const isFocus = focus !== undefined && body.id === focus.id;
        const near = focus !== undefined && isLit(body.id) && (few || isFocus || hub || fade > 0.5);
        // The hubs, the notes most lines meet, keep their names at any zoom, as a map names cities.
        const rest = hub ? Math.max(fade, 0.9) : fade;
        const show = centre || near ? 1 : focus === undefined ? rest : rest * 0.25;
        if (show <= 0.02) continue;
        // The same size on the screen at every zoom, so a name stays readable as the graph shrinks.
        const size = (centre ? 14 : 11) / view.k;
        ctx.font = `${centre ? 600 : 400} ${size}px ${palette.font}`;
        const words = node.label.length > 42 ? `${node.label.slice(0, 41)}…` : node.label;
        const w = ctx.measureText(words).width;
        const p = at(body);
        const top = p.y + body.r + 4 / view.k;
        names.push({ body, words, show, strong: centre || near, size });
        boxes.push({
          id: body.id,
          x: p.x - w / 2,
          y: top,
          w,
          h: size * 1.25,
          rank:
            (centre ? 4e6 : 0) +
            (isFocus ? 3e6 : 0) +
            (body.id === chosen ? 2e6 : 0) +
            (near ? 1e6 : 0) +
            show * 1e3 +
            node.degree,
        });
      }
      const placed = placeLabels(boxes, 4 / view.k);
      for (const name of names) {
        if (!placed.has(name.body.id)) continue;
        const centre = name.body.id === CENTRE;
        ctx.font = `${centre ? 600 : 400} ${name.size}px ${palette.font}`;
        ctx.globalAlpha = name.show * grow;
        const p = at(name.body);
        const y = p.y + name.body.r + 4 / view.k;
        // A halo of the page's own ground keeps a name readable across the lines under it.
        ctx.lineWidth = 3 / view.k;
        ctx.strokeStyle = palette.ground;
        ctx.strokeText(name.words, p.x, y);
        ctx.fillStyle = name.strong ? palette.text : palette.lit;
        ctx.fillText(name.words, p.x, y);
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      frame = 0;
      const lay = layout.current;
      if (lay === undefined) return;
      const moving = lay.alpha > REST;
      if (moving && !still) {
        step(lay);
        if (!fitted) fitView(false);
      }
      // The view eases to where it is going, so it never jumps.
      if (aim !== undefined) {
        const to = aim;
        view.k += (to.k - view.k) * 0.16;
        view.x += (to.x - view.x) * 0.16;
        view.y += (to.y - view.y) * 0.16;
        if (
          Math.abs(to.k - view.k) < 0.0005 &&
          Math.abs(to.x - view.x) < 0.3 &&
          Math.abs(to.y - view.y) < 0.3
        ) {
          Object.assign(view, to);
          aim = undefined;
        }
      }
      // A note opened off the screen, from the tree or a link: the view glides to it.
      const chosen = live.current.selected;
      if (chosen !== chosenWas) {
        chosenWas = chosen;
        const body = chosen === undefined ? undefined : lay.byId.get(chosen);
        if (body !== undefined) {
          const sx = width / 2 + view.x + body.x * view.k;
          const sy = height / 2 + view.y + body.y * view.k;
          const margin = 64;
          if (sx < margin || sx > width - margin || sy < margin || sy > height - margin) {
            const toX = -body.x * view.k;
            const toY = -body.y * view.k;
            if (still) {
              view.x = toX;
              view.y = toY;
            } else glide = { fromX: view.x, fromY: view.y, toX, toY, start: now };
            aim = undefined;
            fitted = true;
          }
        }
      }
      if (glide !== undefined) {
        const t = Math.min(1, (now - glide.start) / GLIDE_MS);
        const eased = 1 - (1 - t) ** 3;
        view.x = glide.fromX + (glide.toX - glide.fromX) * eased;
        view.y = glide.fromY + (glide.toY - glide.fromY) * eased;
        if (t >= 1) glide = undefined;
      }
      draw(now);
      const sparking = !still && (hover !== undefined || live.current.selected !== undefined);
      const entering = !still && now - opened < ENTRANCE_MS;
      const gliding = glide !== undefined || aim !== undefined;
      if ((moving && !still) || sparking || entering || gliding || drag !== undefined) schedule();
    };

    function schedule() {
      if (frame === 0) frame = win.requestAnimationFrame(tick);
    }

    const point = (event: MouseEvent) => {
      const rect = element.getBoundingClientRect();
      return { px: event.clientX - rect.left, py: event.clientY - rect.top };
    };

    // Two fingers on the graph pinch it: the pointers down, and the spread they started at.
    const fingers = new Map<number, { px: number; py: number }>();
    let pinch: { spread: number } | undefined;
    const spreadOf = () => {
      const [a, b] = [...fingers.values()];
      if (a === undefined || b === undefined) return undefined;
      return {
        spread: Math.hypot(a.px - b.px, a.py - b.py),
        px: (a.px + b.px) / 2,
        py: (a.py + b.py) / 2,
      };
    };

    // The note clicked once, opened after a moment unless a second click pins it instead.
    let tapped: { id: string; timer: ReturnType<typeof setTimeout> } | undefined;

    const onDown = (event: PointerEvent) => {
      const lay = layout.current;
      if (lay === undefined || event.button !== 0) return;
      const { px, py } = point(event);
      fingers.set(event.pointerId, { px, py });
      if (fingers.size === 2) {
        // A second finger turns a drag into a pinch: the note dragged is let go where it is.
        if (drag?.body !== undefined && live.current.pins[drag.body.id] === undefined) {
          drag.body.fixed = drag.body.id === CENTRE;
        }
        drag = undefined;
        const now = spreadOf();
        pinch = now === undefined || now.spread === 0 ? undefined : { spread: now.spread };
        element.setPointerCapture(event.pointerId);
        return;
      }
      if (fingers.size > 2) return;
      const world = toWorld(px, py);
      const body = bodyAt(lay, world.x, world.y, 6 / view.k);
      element.setPointerCapture(event.pointerId);
      drag = {
        body,
        startX: px,
        startY: py,
        viewX: view.x,
        viewY: view.y,
        moved: false,
        id: event.pointerId,
      };
      if (body !== undefined && body.id !== CENTRE) body.fixed = true;
      schedule();
    };

    const onMove = (event: PointerEvent) => {
      const lay = layout.current;
      if (lay === undefined) return;
      const { px, py } = point(event);
      if (fingers.has(event.pointerId)) fingers.set(event.pointerId, { px, py });
      if (pinch !== undefined) {
        const now = spreadOf();
        if (now !== undefined && now.spread > 0) {
          zoomAt(now.spread / pinch.spread, now.px, now.py);
          pinch.spread = now.spread;
        }
        return;
      }
      if (drag !== undefined && drag.id === event.pointerId) {
        if (Math.hypot(px - drag.startX, py - drag.startY) > 4) {
          drag.moved = true;
          // Once someone moves the graph, it stays where they put it.
          fitted = true;
          glide = undefined;
          aim = undefined;
        }
        if (!drag.moved) return;
        if (drag.body !== undefined && drag.body.id !== CENTRE) {
          const world = toWorld(px, py);
          drag.body.x = world.x;
          drag.body.y = world.y;
          if (!still) wake(lay, 0.25);
          else settle(lay, 60);
        } else {
          view.x = drag.viewX + (px - drag.startX);
          view.y = drag.viewY + (py - drag.startY);
        }
        schedule();
        return;
      }
      const world = toWorld(px, py);
      const found = bodyAt(lay, world.x, world.y, 6 / view.k);
      if (found !== hover) {
        hover = found;
        element.style.cursor = found === undefined ? 'grab' : 'pointer';
        schedule();
      }
    };

    const onUp = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (fingers.size < 2) pinch = undefined;
      if (drag === undefined || drag.id !== event.pointerId) return;
      const done = drag;
      drag = undefined;
      if (done.body !== undefined && done.body.id !== CENTRE) {
        const pin = live.current.pins[done.body.id] !== undefined;
        // A pinned note dragged stays pinned where it was put down.
        if (pin && done.moved) live.current.onPin?.(done.body.id, done.body);
        done.body.fixed = pin;
      }
      if (!done.moved && done.body !== undefined) {
        const target = done.body;
        const open = () => {
          const node = live.current.graph.nodes.find((each) => each.id === target.id);
          if (node !== undefined) live.current.onOpen(node);
        };
        if (live.current.onPin === undefined || target.id === CENTRE) open();
        else if (tapped !== undefined && tapped.id === target.id) {
          // A second click on the same note: it pins, and the first click's opening is called off.
          clearTimeout(tapped.timer);
          tapped = undefined;
          togglePin(target);
        } else {
          if (tapped !== undefined) clearTimeout(tapped.timer);
          const timer = setTimeout(() => {
            tapped = undefined;
            open();
          }, DOUBLE_MS);
          tapped = { id: target.id, timer };
        }
      }
      schedule();
    };

    const onLeave = () => {
      if (hover !== undefined) {
        hover = undefined;
        schedule();
      }
    };

    const zoomAt = (by: number, px: number, py: number) => {
      const before = toWorld(px, py);
      glide = undefined;
      aim = undefined;
      view.k = Math.min(4, Math.max(0.05, view.k * by));
      view.x = px - width / 2 - before.x * view.k;
      view.y = py - height / 2 - before.y * view.k;
      fitted = true;
      schedule();
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { px, py } = point(event);
      // A trackpad's pinch arrives as a wheel with Control held, in smaller steps.
      zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), px, py);
    };

    // A double-click pins a note where it is, or lets a pinned one go.
    const togglePin = (body: Body) => {
      const lay = layout.current;
      const pin = live.current.onPin;
      if (lay === undefined || pin === undefined) return;
      if (live.current.pins[body.id] === undefined) {
        body.fixed = true;
        pin(body.id, { x: body.x, y: body.y });
      } else {
        body.fixed = false;
        pin(body.id, undefined);
        wake(lay, 0.15);
      }
      schedule();
    };

    // The arrow keys walk from the open note to the neighbour that lies that way.
    const onKey = (event: KeyboardEvent) => {
      const lay = layout.current;
      const way = ARROWS[event.key];
      if (lay === undefined || way === undefined || event.altKey || event.metaKey) return;
      const current = live.current.graph;
      if (nearOf !== current) {
        near = neighbours(current);
        nearOf = current;
      }
      const from = live.current.selected;
      // With no note open, the walk starts at the centre and may go to any note that way.
      const next =
        from !== undefined && lay.byId.has(from)
          ? toward(lay, near, from, way[0], way[1])
          : toward(lay, new Map([[CENTRE, new Set(lay.byId.keys())]]), CENTRE, way[0], way[1]);
      event.preventDefault();
      if (next === undefined) return;
      const node = current.nodes.find((each) => each.id === next);
      if (node !== undefined) live.current.onOpen(node);
    };

    const repaint = () => {
      palette = paletteOf(element);
      schedule();
    };

    api.current = {
      zoom: (by) => zoomAt(by, width / 2, height / 2),
      fit: () => {
        glide = undefined;
        fitView(false);
        schedule();
      },
      redraw: schedule,
      replay: () => {
        const lay = layout.current;
        if (lay === undefined || still) return;
        // Every note back to the centre, to burst out again as the graph first opened.
        const fresh = layoutOf(
          live.current.graph,
          undefined,
          lay.forces,
          live.current.display.size,
        );
        layout.current = fresh;
        opened = performance.now();
        fitted = false;
        fitView(false);
        schedule();
      },
    };

    const observer = new ResizeObserver(resize);
    observer.observe(box);
    const theme = new MutationObserver(repaint);
    theme.observe(element.ownerDocument.documentElement, { attributes: true });
    const scheme = win.matchMedia?.('(prefers-color-scheme: dark)');
    scheme?.addEventListener?.('change', repaint);
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('pointerleave', onLeave);
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('keydown', onKey);
    resize();
    return () => {
      if (frame !== 0) win.cancelAnimationFrame(frame);
      observer.disconnect();
      theme.disconnect();
      scheme?.removeEventListener?.('change', repaint);
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('pointerleave', onLeave);
      element.removeEventListener('wheel', onWheel);
      if (tapped !== undefined) clearTimeout(tapped.timer);
      element.removeEventListener('keydown', onKey);
      api.current = undefined;
    };
  }, []);

  return (
    <div class="brain-graph" ref={holder}>
      <canvas
        ref={canvas}
        class="brain-canvas"
        role="img"
        aria-label={label}
        // The arrow keys walk the graph from the open note, so the graph takes the focus.
        tabIndex={small ? undefined : 0}
        aria-keyshortcuts={small ? undefined : 'ArrowUp ArrowDown ArrowLeft ArrowRight'}
      />
      {small ? null : (
        <div class="brain-zoom">
          <button
            type="button"
            class="brain-zoom-button"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => api.current?.zoom(1.3)}
          >
            <PlusIcon />
          </button>
          <button
            type="button"
            class="brain-zoom-button"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => api.current?.zoom(1 / 1.3)}
          >
            <MinusIcon />
          </button>
          <button
            type="button"
            class="brain-zoom-button"
            aria-label="Fit the graph"
            title="Fit the graph"
            onClick={() => api.current?.fit()}
          >
            <FitIcon />
          </button>
        </div>
      )}
    </div>
  );
}
