/**
 * Which edges of the board have columns past them, kept on the board's own element as
 * `data-more="start end"` for the fade that says so (app.css): a scroll bar may not show until
 * the board is scrolled, and six columns rarely fit. Set on the element directly, since a
 * scroll is no reason to draw the board again.
 */

/** What the edge follower reads and writes, so a test can hand it a plain object. */
export interface Scroller {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(type: 'scroll', listener: () => void, options: { passive: true }): void;
  removeEventListener(type: 'scroll', listener: () => void): void;
}

/** The edges with more past them, as the attribute holds them: '', 'start', 'end' or both. */
export function edgesOf(scroller: Pick<Scroller, 'scrollLeft' | 'clientWidth' | 'scrollWidth'>) {
  // A pixel's slack: zoom can leave a scroll position a fraction short of its end.
  const left = Math.abs(scroller.scrollLeft);
  const start = left > 1;
  const end = left + scroller.clientWidth < scroller.scrollWidth - 1;
  return [start ? 'start' : '', end ? 'end' : ''].filter((edge) => edge !== '').join(' ');
}

/** Keeps `data-more` true as the board scrolls or resizes. Returns how to stop. */
export function followEdges(scroller: Scroller): () => void {
  const mark = () => {
    const more = edgesOf(scroller);
    if (more === '') scroller.removeAttribute('data-more');
    else scroller.setAttribute('data-more', more);
  };
  mark();
  scroller.addEventListener('scroll', mark, { passive: true });
  const resized =
    typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => mark());
  if (resized !== undefined && scroller instanceof Element) resized.observe(scroller);
  return () => {
    scroller.removeEventListener('scroll', mark);
    resized?.disconnect();
  };
}
