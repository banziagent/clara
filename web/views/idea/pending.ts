/**
 * The plan's edits on their way to the server. Apply waits until none is, and a read of the plan
 * is not shown over them. Edits that cross may each be answered with the plan before the other
 * was saved, so when more than one was on its way, the plan is read again once the last is back
 * rather than any one answer taken as the whole truth.
 */
export interface PendingEdits {
  /** The items being saved, one entry for each edit on its way. */
  readonly items: readonly string[];
  start(item: string): void;
  /**
   * One edit is back. `wait` while others are still on their way, `take` its answer when it was
   * the only one, or `read` the plan again when others crossed it.
   */
  finish(item: string): 'wait' | 'take' | 'read';
}

export function pendingEdits(): PendingEdits {
  let items: string[] = [];
  let crossed = false;
  return {
    get items() {
      return items;
    },
    start(item) {
      if (items.length > 0) crossed = true;
      items = [...items, item];
    },
    finish(item) {
      const at = items.indexOf(item);
      if (at >= 0) items = [...items.slice(0, at), ...items.slice(at + 1)];
      if (items.length > 0) return 'wait';
      const answer = crossed ? 'read' : 'take';
      crossed = false;
      return answer;
    },
  };
}
