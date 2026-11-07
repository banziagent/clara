/** The review queue: only work in review, the one changed longest ago first. */
import { describe, expect, it } from 'vitest';
import { reviewQueue } from '../../../web/views/review/review.js';
import { card } from './fakes.js';

describe('reviewQueue', () => {
  it('keeps only tickets in review, the one changed longest ago first', () => {
    const queue = reviewQueue([
      card('CLA-1', { status: 'in_review', updated: '2026-11-17T12:00:00.000Z' }),
      card('CLA-2', { status: 'in_progress', updated: '2026-11-17T08:00:00.000Z' }),
      card('CLA-3', { status: 'in_review', updated: '2026-11-17T09:00:00.000Z' }),
      card('CLA-4', { status: 'done', updated: '2026-11-17T07:00:00.000Z' }),
    ]);
    expect(queue.map((one) => one.id)).toEqual(['CLA-3', 'CLA-1']);
  });

  it('puts two changed at the same moment in id order, as people count', () => {
    const at = '2026-11-17T12:00:00.000Z';
    const queue = reviewQueue([
      card('CLA-9', { status: 'in_review', updated: at }),
      card('CLA-10', { status: 'in_review', updated: at }),
      card('CLA-8', { status: 'in_review', updated: at }),
    ]);
    expect(queue.map((one) => one.id)).toEqual(['CLA-8', 'CLA-9', 'CLA-10']);
  });
});
