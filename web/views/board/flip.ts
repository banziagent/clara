/**
 * Card travel (docs/DESIGN.md, "Motion"): when a card changes place, whoever moved it, it
 * glides from where it was to where it is, so a person watching the board sees what an agent
 * just did instead of a card blinking out of one column and into another. Measured First,
 * placed Last, Inverted with a transform and Played back to nothing.
 *
 * With reduced motion asked for, nothing travels; a card that changed column fades an outline
 * instead, so the change is still seen.
 */

const TRAVEL_MS = 360;
const STAGGER_MS = 30;
/** No more than this many cards stagger; the rest start with the last of them. */
const MOST_STAGGERED = 8;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export interface Spot {
  rect: DOMRect;
  column: string | undefined;
}

/** Where every card on the board is now, by ticket. */
export function measure(root: Element): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  for (const element of root.querySelectorAll<HTMLElement>('[data-card]')) {
    const id = element.dataset.card;
    if (id === undefined) continue;
    const column = element.closest<HTMLElement>('[data-column]');
    spots.set(id, {
      rect: element.getBoundingClientRect(),
      column:
        column === null ? undefined : `${column.dataset.lane ?? ''}/${column.dataset.column ?? ''}`,
    });
  }
  return spots;
}

export function reducedMotion(win: Window | undefined): boolean {
  return win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * Moves each card from where it was to where it is. Cards that arrived in another column also
 * get `card-slot-arrived`, which outlines them for a moment in the hue of who moved them.
 */
export function play(
  root: Element,
  before: ReadonlyMap<string, Spot>,
  options: { reduced: boolean; skip?: string },
): void {
  let moved = 0;
  for (const element of root.querySelectorAll<HTMLElement>('[data-card]')) {
    const id = element.dataset.card;
    if (id === undefined || id === options.skip) continue;
    const was = before.get(id);
    if (was === undefined) continue;
    const now = element.getBoundingClientRect();
    const dx = was.rect.left - now.left;
    const dy = was.rect.top - now.top;
    const column = element.closest<HTMLElement>('[data-column]');
    const where =
      column === null ? undefined : `${column.dataset.lane ?? ''}/${column.dataset.column ?? ''}`;
    const crossed = where !== was.column;
    if (crossed) {
      element.classList.remove('card-slot-arrived');
      // Reading a size restarts the outline's animation on a card that arrives twice.
      void element.offsetWidth;
      element.classList.add('card-slot-arrived');
      element.addEventListener(
        'animationend',
        () => element.classList.remove('card-slot-arrived'),
        { once: true },
      );
    }
    if (options.reduced || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) continue;
    if (typeof element.animate !== 'function') continue;
    const delay = Math.min(moved, MOST_STAGGERED) * STAGGER_MS;
    moved++;
    element.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: TRAVEL_MS, easing: EASE, delay, fill: 'backwards' },
    );
  }
}
