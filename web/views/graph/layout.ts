/**
 * The dependency graph's layout (SPEC D7, "Graph"), written by hand: a layered drawing in the
 * manner of Sugiyama, small enough to read in one sitting.
 *
 * 1. Loops are set aside. Clara refuses a dependency that closes one, but a file edited by hand
 *    can still hold one; each edge that would close a loop is reported and not laid out.
 * 2. Each ticket goes in a column one further right than its furthest dependency, so work flows
 *    left to right and a column holds what could be worked on at the same time.
 * 3. An edge that skips columns gets a pass in each column it crosses, a slot of its own, so it
 *    never runs under a ticket.
 * 4. Each column is put in order to cross fewer edges: a few sweeps that sort each column by the
 *    mean place of its neighbours in the column before, then after. The best order found wins;
 *    ties keep the board's rank, so the drawing does not move when nothing changed.
 *
 * Nothing here knows about the page: it takes ids and dependencies and gives slots and points.
 */

/** One place in a column: a ticket, or an edge passing through. */
export type Slot = { kind: 'node'; id: string } | { kind: 'pass'; edge: number };

export interface Edge {
  /** The dependency, which is done first. */
  from: string;
  /** The ticket that waits for it. */
  to: string;
}

export interface Layout {
  /** The columns, left to right, each top to bottom. */
  columns: Slot[][];
  /** Every edge laid out, by index; a pass names its edge by this index. */
  edges: Edge[];
  /** The edges set aside because each would close a loop. */
  loops: Edge[];
}

/** Sweeps tried at most: each one a pass left to right or right to left. */
const SWEEPS = 8;

/**
 * Lays out `ids`, given in the board's rank order, with what each depends on. Dependencies on
 * ids not in the list are left out: the caller decides what the graph holds.
 */
export function layout(
  ids: readonly string[],
  dependsOn: (id: string) => readonly string[],
): Layout {
  const inScope = new Set(ids);
  const rank = new Map(ids.map((id, index) => [id, index]));
  const deps = new Map<string, string[]>();
  for (const id of ids) {
    // Each dependency once, in rank order, so the result does not depend on the file's order.
    const own = [...new Set(dependsOn(id))].filter((dep) => inScope.has(dep) && dep !== id);
    deps.set(
      id,
      own.sort((a, b) => (rank.get(a) as number) - (rank.get(b) as number)),
    );
  }

  const loops = setAsideLoops(ids, deps);
  const layer = layers(ids, deps);

  const edges: Edge[] = [];
  const width = Math.max(0, ...ids.map((id) => layer.get(id) as number)) + 1;
  const columns: Slot[][] = Array.from({ length: ids.length === 0 ? 0 : width }, () => []);
  for (const id of ids) columns[layer.get(id) as number]?.push({ kind: 'node', id });
  for (const to of ids) {
    for (const from of deps.get(to) as string[]) {
      const index = edges.push({ from, to }) - 1;
      for (
        let column = (layer.get(from) as number) + 1;
        column < (layer.get(to) as number);
        column++
      ) {
        columns[column]?.push({ kind: 'pass', edge: index });
      }
    }
  }
  return { columns: order(columns, edges), edges, loops };
}

/**
 * Takes out of `deps` each edge that closes a loop, found by a walk in rank order, and returns
 * them. What is left has no loop.
 */
function setAsideLoops(ids: readonly string[], deps: Map<string, string[]>): Edge[] {
  const loops: Edge[] = [];
  const state = new Map<string, 'open' | 'done'>();
  for (const start of ids) {
    if (state.has(start)) continue;
    // Iterative, as a chain can be long: each frame is a ticket and the next dependency to try.
    const stack: { id: string; next: number }[] = [{ id: start, next: 0 }];
    state.set(start, 'open');
    while (stack.length > 0) {
      const frame = stack[stack.length - 1] as { id: string; next: number };
      const own = deps.get(frame.id) as string[];
      if (frame.next >= own.length) {
        state.set(frame.id, 'done');
        stack.pop();
        continue;
      }
      const dep = own[frame.next] as string;
      if (state.get(dep) === 'open') {
        loops.push({ from: dep, to: frame.id });
        own.splice(frame.next, 1);
        continue;
      }
      frame.next += 1;
      if (!state.has(dep)) {
        state.set(dep, 'open');
        stack.push({ id: dep, next: 0 });
      }
    }
  }
  return loops;
}

/** Each ticket's column: none for one that waits for nothing, else one past its furthest. */
function layers(ids: readonly string[], deps: Map<string, string[]>): Map<string, number> {
  const layer = new Map<string, number>();
  const waiting = new Map(ids.map((id) => [id, (deps.get(id) as string[]).length]));
  const dependants = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const id of ids) for (const dep of deps.get(id) as string[]) dependants.get(dep)?.push(id);
  const ready = ids.filter((id) => waiting.get(id) === 0);
  for (const id of ready) layer.set(id, 0);
  while (ready.length > 0) {
    const id = ready.shift() as string;
    for (const next of dependants.get(id) as string[]) {
      layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(id) as number) + 1));
      const left = (waiting.get(next) as number) - 1;
      waiting.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return layer;
}

function slotKey(slot: Slot): string {
  return slot.kind === 'node' ? `n:${slot.id}` : `p:${slot.edge}`;
}

/** The slots each slot is joined to in the column before it and the column after it. */
function neighbours(columns: Slot[][], edges: Edge[]) {
  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  // A long edge's passes share one key, so each join is kept once: a pass is joined to the
  // pass beside it, and only one column beside it holds that pass.
  const join = (left: string, right: string) => {
    const onward = after.get(left) ?? [];
    if (!onward.includes(right)) after.set(left, [...onward, right]);
    const back = before.get(right) ?? [];
    if (!back.includes(left)) before.set(right, [...back, left]);
  };
  const column = new Map<string, number>();
  columns.forEach((slots, index) => {
    for (const slot of slots) column.set(slotKey(slot), index);
  });
  edges.forEach((edge, index) => {
    // The edge's chain: its dependency, each pass, the ticket that waits.
    const chain = [`n:${edge.from}`];
    const start = column.get(`n:${edge.from}`) as number;
    const end = column.get(`n:${edge.to}`) as number;
    for (let at = start + 1; at < end; at++) chain.push(`p:${index}`);
    chain.push(`n:${edge.to}`);
    for (let i = 1; i < chain.length; i++) join(chain[i - 1] as string, chain[i] as string);
  });
  return { before, after };
}

/** How many pairs of edges cross between each column and the next, in all. */
export function crossings(columns: Slot[][], edges: Edge[]): number {
  const { after } = neighbours(columns, edges);
  let count = 0;
  for (let index = 0; index + 1 < columns.length; index++) {
    const here = columns[index] as Slot[];
    const next = new Map((columns[index + 1] as Slot[]).map((slot, at) => [slotKey(slot), at]));
    const lines: [number, number][] = [];
    here.forEach((slot, at) => {
      for (const right of after.get(slotKey(slot)) ?? []) {
        const to = next.get(right);
        if (to !== undefined) lines.push([at, to]);
      }
    });
    for (let a = 0; a < lines.length; a++) {
      for (let b = a + 1; b < lines.length; b++) {
        const [a1, a2] = lines[a] as [number, number];
        const [b1, b2] = lines[b] as [number, number];
        if ((a1 - b1) * (a2 - b2) < 0) count += 1;
      }
    }
  }
  return count;
}

/** Sorts each column by its neighbours' mean place, sweeping both ways, and keeps the best. */
function order(columns: Slot[][], edges: Edge[]): Slot[][] {
  const { before, after } = neighbours(columns, edges);
  let current = columns.map((slots) => [...slots]);
  let best = current;
  let fewest = crossings(current, edges);
  for (let sweep = 0; sweep < SWEEPS && fewest > 0; sweep++) {
    const rightward = sweep % 2 === 0;
    const next = current.map((slots) => [...slots]);
    const indices = next.map((_, index) => index);
    for (const index of rightward ? indices.slice(1) : indices.slice(0, -1).reverse()) {
      const beside = next[rightward ? index - 1 : index + 1] as Slot[];
      const place = new Map(beside.map((slot, at) => [slotKey(slot), at]));
      const joined = rightward ? before : after;
      const slots = next[index] as Slot[];
      const keyed = slots.map((slot, at) => {
        const places = (joined.get(slotKey(slot)) ?? [])
          .map((key) => place.get(key))
          .filter((at): at is number => at !== undefined);
        // A slot with nothing on that side keeps its place.
        const mean = places.length === 0 ? at : places.reduce((s, p) => s + p, 0) / places.length;
        return { slot, mean, at };
      });
      keyed.sort((a, b) => a.mean - b.mean || a.at - b.at);
      next[index] = keyed.map((entry) => entry.slot);
    }
    const count = crossings(next, edges);
    if (count < fewest) {
      fewest = count;
      best = next;
    }
    current = next;
  }
  return best;
}

// -----------------------------------------------------------------------------------------
// Geometry
// -----------------------------------------------------------------------------------------

export interface Sizes {
  /** A ticket's box. */
  nodeWidth: number;
  nodeHeight: number;
  /** The height a passing edge takes in a column. */
  passHeight: number;
  /** Between columns, where the edges bend. */
  columnGap: number;
  /** Between slots in a column. */
  rowGap: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Drawing {
  width: number;
  height: number;
  /** Each ticket's box, its top left corner. */
  nodes: Map<string, Point>;
  /** Each edge, by its index in the layout, as an SVG path from its dependency to its ticket. */
  paths: string[];
}

/**
 * Where everything goes: columns side by side, each slot under the one before, each column
 * centred on the tallest. An edge leaves its dependency's right side, runs level through each
 * pass, and enters its ticket's left side, bending in the gaps between columns.
 */
export function draw(layout: Layout, sizes: Sizes): Drawing {
  const height = (slot: Slot) => (slot.kind === 'node' ? sizes.nodeHeight : sizes.passHeight);
  const tall = (slots: Slot[]) =>
    slots.reduce((sum, slot) => sum + height(slot), 0) +
    Math.max(0, slots.length - 1) * sizes.rowGap;
  const total = Math.max(0, ...layout.columns.map(tall));
  const nodes = new Map<string, Point>();
  /** Each edge's points through its passes, left to right. */
  const through = new Map<number, Point[]>();
  layout.columns.forEach((slots, column) => {
    const x = column * (sizes.nodeWidth + sizes.columnGap);
    let y = (total - tall(slots)) / 2;
    for (const slot of slots) {
      if (slot.kind === 'node') nodes.set(slot.id, { x, y });
      else {
        const mid = y + sizes.passHeight / 2;
        through.set(slot.edge, [
          ...(through.get(slot.edge) ?? []),
          { x, y: mid },
          { x: x + sizes.nodeWidth, y: mid },
        ]);
      }
      y += height(slot) + sizes.rowGap;
    }
  });
  const paths = layout.edges.map((edge, index) => {
    const from = nodes.get(edge.from) as Point;
    const to = nodes.get(edge.to) as Point;
    const points = [
      { x: from.x + sizes.nodeWidth, y: from.y + sizes.nodeHeight / 2 },
      ...(through.get(index) ?? []),
      { x: to.x, y: to.y + sizes.nodeHeight / 2 },
    ];
    return pathThrough(points);
  });
  const columns = layout.columns.length;
  return {
    width: columns === 0 ? 0 : columns * sizes.nodeWidth + (columns - 1) * sizes.columnGap,
    height: total,
    nodes,
    paths,
  };
}

/** Level through each pass, an S-bend across each gap: points come in pairs after the first. */
function pathThrough(points: Point[]): string {
  const round = (n: number) => Math.round(n * 10) / 10;
  const [first, ...rest] = points as [Point, ...Point[]];
  let d = `M${round(first.x)} ${round(first.y)}`;
  let at = first;
  rest.forEach((point, index) => {
    // Odd steps run level through a pass; even ones cross a gap.
    if (index % 2 === 1) d += ` H${round(point.x)}`;
    else {
      const bend = (point.x - at.x) / 2;
      d += ` C${round(at.x + bend)} ${round(at.y)} ${round(point.x - bend)} ${round(point.y)} ${round(point.x)} ${round(point.y)}`;
    }
    at = point;
  });
  return d;
}
