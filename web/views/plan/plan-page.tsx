/**
 * The plan (D-164): what the planning chat proposed with `clara plan`, as a tree to edit, then
 * apply or discard. It was a tab beside the idea; it is a page of its own, and Home says when
 * one waits. Saying "yes, go" in the chat applies it too.
 */
import { PlanPane } from '../idea/plan.js';

export function PlanView() {
  return (
    <section class="plan-page" aria-label="Plan">
      <PlanPane />
    </section>
  );
}
