/**
 * What makes a good plan (D10, D-120), as every planner is told it: `clara plan` puts it in the
 * planner's prompt, and the plan prompt and skill put it in an interactive session. One list,
 * so the two never drift.
 */

/** How to shape a plan, one point a line. */
export const PLAN_GUIDE: readonly string[] = Object.freeze([
  'Group the work into a few epics, the big pieces of the idea, and put each story under one.',
  'Keep each story to one working session for one agent: 1 to 5 points. Split anything bigger.',
  'Give each story a title that starts with a verb, and two to five acceptance criteria a reviewer can check without asking you.',
  'Say what each story waits for in `depends_on`, only where it really cannot start before the other is done, so the rest can go at once.',
  'Suggest sprints of about two weeks, in the order the work should land, and put each story in one.',
  'Name the risks you see and the questions a person must answer, rather than guessing.',
  'Do not plan work that is already on the board. Propose changes to the tickets the idea has moved past, and name the ones it no longer needs, each with its reason.',
]);

/** The guide as a Markdown list. */
export function planGuideMarkdown(): string {
  return PLAN_GUIDE.map((line) => `- ${line}`).join('\n');
}
