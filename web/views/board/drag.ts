/**
 * Dragging a card with a mouse, pen or finger, on pointer events alone (C1: no drag-and-drop
 * library). A mouse starts a drag once it has moved a few pixels, so a click still opens the
 * card; a finger has to rest on the card first, so a swipe still scrolls the board. A copy of
 * the card follows the pointer while the card itself stays in place, dimmed, until the drop.
 */

/** How far a mouse moves before a press becomes a drag. */
export const DRAG_SLOP = 4;
/** How long a finger rests on a card before it lifts. */
export const LONG_PRESS_MS = 300;
/** How far a finger may wander while resting before it counts as a scroll. */
const TOUCH_SLOP = 8;
/** How close to an edge the pointer comes before the board scrolls, and how fast. */
const EDGE = 48;
const SCROLL_STEP = 14;

export interface DragTarget {
  status: string;
  lane: string | null;
  index: number;
}

export interface DragCallbacks<T = DragTarget> {
  /** The card lifted. */
  start(id: string): void;
  /** Where it would land now, or nowhere. */
  over(target: T | undefined): void;
  /** Let go over a target. */
  drop(id: string, target: T): void;
  /** Let go anywhere else, or Escape. */
  cancel(): void;
}

/** Where a card dragged to (x, y) would land, read from the board's columns. */
export function targetAt(x: number, y: number, id: string, root: Element): DragTarget | undefined {
  const hit = root.ownerDocument.elementFromPoint(x, y);
  const column = hit?.closest<HTMLElement>('[data-column]');
  if (column === null || column === undefined || !root.contains(column)) return undefined;
  const status = column.dataset.column;
  if (status === undefined) return undefined;
  const lane = column.dataset.lane === undefined ? null : column.dataset.lane;
  const cards = [...column.querySelectorAll<HTMLElement>('[data-card]')].filter(
    (card) => card.dataset.card !== id,
  );
  let index = cards.length;
  for (const [at, card] of cards.entries()) {
    const box = card.getBoundingClientRect();
    if (y < box.top + box.height / 2) {
      index = at;
      break;
    }
  }
  return { status, lane, index };
}

/** The nearest ancestor that scrolls along an axis, up to the root. */
function scroller(from: Element | null, axis: 'x' | 'y', root: Element): HTMLElement | undefined {
  for (let at = from; at !== null; at = at.parentElement) {
    const element = at as HTMLElement;
    const style = getComputedStyle(element);
    const overflow = axis === 'x' ? style.overflowX : style.overflowY;
    const room =
      axis === 'x'
        ? element.scrollWidth > element.clientWidth
        : element.scrollHeight > element.clientHeight;
    if (room && (overflow === 'auto' || overflow === 'scroll')) return element;
    if (at === root) break;
  }
  return undefined;
}

/**
 * Starts watching a press on a card. Returns at once; the drag, if there is one, runs on the
 * window's pointer events until the pointer is let go. Where it would land is read from the
 * board's columns, unless `find` says otherwise (a long list finds it from where its rows are
 * drawn, since most of them are not on the page).
 */
export function pressCard<T = DragTarget>(
  event: PointerEvent,
  id: string,
  face: HTMLElement,
  root: HTMLElement,
  callbacks: DragCallbacks<T>,
  find: (x: number, y: number) => T | undefined = (x, y) =>
    targetAt(x, y, id, root) as T | undefined,
): void {
  if (event.button !== 0 || event.isPrimary === false) return;
  const touch = event.pointerType === 'touch';
  const startX = event.clientX;
  const startY = event.clientY;
  const win = face.ownerDocument.defaultView ?? window;
  let x = startX;
  let y = startY;
  let dragging = false;
  let ghost: HTMLElement | undefined;
  let offsetX = 0;
  let offsetY = 0;
  let target: T | undefined;
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const place = () => {
    if (ghost !== undefined)
      ghost.style.transform = `translate(${x - offsetX}px, ${y - offsetY}px)`;
  };

  const aim = () => {
    const next = find(x, y);
    if (JSON.stringify(next) !== JSON.stringify(target)) {
      target = next;
      callbacks.over(target);
    }
  };

  // Scrolls the board and the column under the pointer while it rests near an edge.
  const tick = () => {
    const hit = face.ownerDocument.elementFromPoint(x, y);
    const across = scroller(hit, 'x', root);
    if (across !== undefined) {
      const box = across.getBoundingClientRect();
      if (x < box.left + EDGE) across.scrollLeft -= SCROLL_STEP;
      else if (x > box.right - EDGE) across.scrollLeft += SCROLL_STEP;
    }
    const down = scroller(hit, 'y', root);
    if (down !== undefined) {
      const box = down.getBoundingClientRect();
      if (y < box.top + EDGE) down.scrollTop -= SCROLL_STEP;
      else if (y > box.bottom - EDGE) down.scrollTop += SCROLL_STEP;
    }
    aim();
    frame = win.requestAnimationFrame(tick);
  };

  const lift = () => {
    dragging = true;
    const box = face.getBoundingClientRect();
    offsetX = x - box.left;
    offsetY = y - box.top;
    ghost = face.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('id');
    ghost.removeAttribute('tabindex');
    ghost.removeAttribute('role');
    ghost.setAttribute('aria-hidden', 'true');
    for (const element of ghost.querySelectorAll('[id]')) element.removeAttribute('id');
    ghost.classList.add('card-ghost');
    ghost.style.width = `${box.width}px`;
    face.ownerDocument.body.append(ghost);
    place();
    callbacks.start(id);
    aim();
    frame = win.requestAnimationFrame(tick);
  };

  const finish = (dropped: boolean) => {
    clearTimeout(timer);
    win.cancelAnimationFrame(frame);
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    win.removeEventListener('pointercancel', cancel);
    win.removeEventListener('keydown', key, true);
    face.removeEventListener('touchmove', still);
    face.removeEventListener('contextmenu', quiet);
    ghost?.remove();
    if (!dragging) return;
    // The click that follows the release would open the card.
    win.addEventListener('click', swallow, { capture: true, once: true });
    win.setTimeout(() => win.removeEventListener('click', swallow, { capture: true }), 0);
    if (dropped && target !== undefined) callbacks.drop(id, target);
    else callbacks.cancel();
  };

  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    x = next.clientX;
    y = next.clientY;
    if (dragging) {
      place();
      return;
    }
    const far = Math.hypot(x - startX, y - startY);
    if (touch ? far > TOUCH_SLOP : far > DRAG_SLOP) {
      if (touch) finish(false);
      else lift();
    }
  };
  const up = (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) finish(true);
  };
  const cancel = (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) finish(false);
  };
  const key = (next: KeyboardEvent) => {
    if (next.key === 'Escape' && dragging) {
      next.preventDefault();
      next.stopPropagation();
      target = undefined;
      finish(false);
    }
  };
  // Once a finger has lifted a card, moving it drags rather than scrolls.
  const still = (next: TouchEvent) => {
    if (dragging) next.preventDefault();
  };
  const quiet = (next: Event) => next.preventDefault();
  const swallow = (next: Event) => {
    next.stopPropagation();
    next.preventDefault();
  };

  win.addEventListener('pointermove', move);
  win.addEventListener('pointerup', up);
  win.addEventListener('pointercancel', cancel);
  win.addEventListener('keydown', key, true);
  if (touch) {
    face.addEventListener('touchmove', still, { passive: false });
    face.addEventListener('contextmenu', quiet);
    timer = setTimeout(lift, LONG_PRESS_MS);
  }
}
