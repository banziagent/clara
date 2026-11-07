/**
 * What each way a run ends is called, and whether it is good news, a person's turn, or
 * something gone wrong: shared by `clara runs`, `clara work` and the browser's runs view, so
 * the three say the same. Types only from the run model, so a page can import it without zod.
 */
import type { RunOutcome } from './run.js';

/** How a run ended, in words. */
export const ENDED: Record<RunOutcome, string> = {
  review: 'handed in',
  approved: 'approved',
  changes: 'sent back',
  commented: 'commented',
  blocked: 'blocked',
  failed: 'failed',
  limit: 'stopped at a limit',
  stopped: 'stopped',
  crashed: 'crashed',
};

export type OutcomeTone = 'good' | 'wait' | 'bad';

/** Whether an outcome is the run doing its job, a person's turn, or something gone wrong. */
export function outcomeTone(outcome: RunOutcome): OutcomeTone {
  if (outcome === 'review' || outcome === 'approved' || outcome === 'commented') return 'good';
  return outcome === 'blocked' || outcome === 'stopped' || outcome === 'changes' ? 'wait' : 'bad';
}
