/**
 * The graph of the second brain, drawn on a canvas (D-165), as Obsidian draws its graph: every
 * note a dot sized by its links, the project at the centre, the notes bursting out from it when
 * the graph opens. Pointing at a note lights it, its lines and its neighbours, and dims the
 * rest, while small sparks run along its lines. Drag a note to pull the graph, drag the space
 * to move it, wheel to zoom, click a note to open it.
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
  type Body,
  bodyAt,
  boundsOf,
  type LabelBox,
  type Layout,
  layoutOf,
  placeLabels,
  REST,
  settle,
  step,
  wake,
  warmSteps,
} from './force.js';

/** The token each group is drawn in. */
const HUES: Record<Group, string> = {
  tickets: '--clara-agent-3',
  planning: '--clara-agent-1',
  people: '--clara-agent-6',
  knowledge: '--clara-agent-4',
  talk: '--clara-agent-2',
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
}

/** How long the notes take to come out of the centre when the graph opens. */
/** How many lines make a note a hub, named at every zoom. */
const HUB = 8;
const ENTRANCE_MS = 900;
/** How long the view takes to glide to a note opened off the screen. */
const GLIDE_MS = 520;
/** A lit note names its neighbours only when there are few enough to read. */
const NAMED_NEAR = 12;

export function GraphCanvas({ graph, selected, kept, label, onOpen }: GraphCanvasProps) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // What the draw loop reads; kept in a ref so a new prop does not start the loop over.
  const live = useRef({ graph, selected, kept, onOpen });
  live.current = { graph, selected, kept, onOpen };
  const api = useRef<{ zoom(by: number): void; fit(): void; redraw(): void } | undefined>(
    undefined,
  );
  const layout = useRef<Layout | undefined>(undefined);

  // A new graph keeps the places of the notes it shares with the old one.
  useEffect(() => {
    const before = layout.current;
    layout.current = layoutOf(graph, before);
    const win = canvas.current?.ownerDocument.defaultView ?? undefined;
    // Laid out before the first frame: the notes burst out to their places and the view is
    // fitted once, instead of the view chasing a layout still moving.
    if (reducedMotion(win)) settle(layout.current);
    else if (before === undefined) settle(layout.current, warmSteps(graph.nodes.length));
    api.current?.redraw();
  }, [graph]);

  useEffect(() => {
    api.current?.redraw();
  }, [selected, kept]);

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
    const opened = performance.now();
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
      const top = 56;
      const bottom = (legend?.height ?? 0) + 40;
      const side = 56;
      const k = Math.min(
        2.2,
        Math.max(0.2, Math.min((width - side * 2) / bounds.w, (height - top - bottom) / bounds.h)),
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
      const { graph: current, selected: chosen, kept: keep } = live.current;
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
      ctx.translate(width / 2 + view.x, height / 2 + view.y);
      ctx.scale(view.k, view.k);
      // Notes come out from the centre: each sits at its place times how far the burst has gone.
      const at = (body: Body) => ({ x: body.x * grow, y: body.y * grow });

      // Lines.
      ctx.lineCap = 'round';
      for (const [a, b] of lay.links) {
        const on = focus !== undefined && (a.id === focus.id || b.id === focus.id);
        const faded = (focus !== undefined && !on) || !isKept(a.id) || !isKept(b.id);
        ctx.globalAlpha = (faded ? 0.12 : on ? 0.9 : 0.55) * grow;
        ctx.strokeStyle = on
          ? palette.hue[nodes.get(focus?.id ?? '')?.group ?? 'other']
          : palette.line;
        ctx.lineWidth = (on ? 1.6 : 1) / view.k;
        const pa = at(a);
        const pb = at(b);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
        // Sparks run out from the lit note along each of its lines.
        if (on && !still && focus !== undefined) {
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
        const r = body.r * (body === hover ? 1.35 : 1) * (0.4 + 0.6 * appear);
        ctx.globalAlpha = (faded ? 0.18 : 1) * appear;
        const colour = palette.hue[node.group];
        if (node.group === 'ghost') {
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
      const fade = Math.min(1, Math.max(0, (view.k - 0.7) / 0.6));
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

    const point = (event: PointerEvent | WheelEvent) => {
      const rect = element.getBoundingClientRect();
      return { px: event.clientX - rect.left, py: event.clientY - rect.top };
    };

    const onDown = (event: PointerEvent) => {
      const lay = layout.current;
      if (lay === undefined || event.button !== 0) return;
      const { px, py } = point(event);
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
      if (drag === undefined || drag.id !== event.pointerId) return;
      const done = drag;
      drag = undefined;
      if (done.body !== undefined && done.body.id !== CENTRE) done.body.fixed = false;
      if (!done.moved && done.body !== undefined) {
        const node = live.current.graph.nodes.find((each) => each.id === done.body?.id);
        if (node !== undefined) live.current.onOpen(node);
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
      view.k = Math.min(4, Math.max(0.15, view.k * by));
      view.x = px - width / 2 - before.x * view.k;
      view.y = py - height / 2 - before.y * view.k;
      fitted = true;
      schedule();
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { px, py } = point(event);
      zoomAt(Math.exp(-event.deltaY * 0.0015), px, py);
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
      api.current = undefined;
    };
  }, []);

  return (
    <div class="brain-graph" ref={holder}>
      <canvas ref={canvas} class="brain-canvas" role="img" aria-label={label} />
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
    </div>
  );
}
