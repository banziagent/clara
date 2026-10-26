import { describe, expect, it } from 'vitest';
import { edgesOf, followEdges, type Scroller } from '../../../web/views/board/edges.js';

/** A board 1,000 wide showing 600 of it, scrolled to `at`. */
function board(at: number) {
  const attributes = new Map<string, string>();
  let listener: (() => void) | undefined;
  const scroller = {
    scrollLeft: at,
    clientWidth: 600,
    scrollWidth: 1000,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    addEventListener: (_: 'scroll', added: () => void) => {
      listener = added;
    },
    removeEventListener: (_: 'scroll', removed: () => void) => {
      if (removed === listener) listener = undefined;
    },
  } satisfies Scroller;
  return {
    scroller,
    attributes,
    scroll: () => listener?.(),
    listening: () => listener !== undefined,
  };
}

describe('the edges of the board with columns past them', () => {
  it('names the end at the start, both in the middle and the start at the end', () => {
    expect(edgesOf({ scrollLeft: 0, clientWidth: 600, scrollWidth: 1000 })).toBe('end');
    expect(edgesOf({ scrollLeft: 200, clientWidth: 600, scrollWidth: 1000 })).toBe('start end');
    expect(edgesOf({ scrollLeft: 400, clientWidth: 600, scrollWidth: 1000 })).toBe('start');
  });

  it('names none when every column fits, or a pixel short of an edge', () => {
    expect(edgesOf({ scrollLeft: 0, clientWidth: 1000, scrollWidth: 1000 })).toBe('');
    expect(edgesOf({ scrollLeft: 0.5, clientWidth: 999.5, scrollWidth: 1000 })).toBe('');
  });

  it('counts a right-to-left board, whose scroll runs below zero, the same way', () => {
    expect(edgesOf({ scrollLeft: -400, clientWidth: 600, scrollWidth: 1000 })).toBe('start');
  });

  it('keeps the attribute true as the board scrolls, and stops when asked', () => {
    const { scroller, attributes, scroll, listening } = board(0);
    const stop = followEdges(scroller);
    expect(attributes.get('data-more')).toBe('end');
    scroller.scrollLeft = 400;
    scroll();
    expect(attributes.get('data-more')).toBe('start');
    scroller.clientWidth = 1000;
    scroller.scrollLeft = 0;
    scroll();
    expect(attributes.has('data-more')).toBe(false);
    stop();
    expect(listening()).toBe(false);
  });
});
