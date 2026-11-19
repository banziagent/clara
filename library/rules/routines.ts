/**
 * When a routine is due (D14). A routine has one occurrence at a time: the latest day its
 * schedule names, on or before today. Its ticket is made once for that occurrence and carries
 * the occurrence in `origin`, so running routines again, or from two places, makes nothing
 * twice. A run missed for weeks makes the current occurrence's ticket, not one for every week
 * missed: a pile of the same chore is not what anyone wants back.
 *
 * Days are UTC dates, like every date Clara sets.
 */

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DAY_MS = 86_400_000;

function dateOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The occurrence of a schedule that is due on `today` (`YYYY-MM-DD`): today itself for
 * `daily`, the latest of that weekday for `weekly:<day>`, and the latest of that day of the
 * month for `monthly:<n>`, which is at most 28 so every month has it.
 */
export function occurrence(every: string, today: string): string {
  const day = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(day)) throw new Error(`Not a date: ${today}`);
  if (every === 'daily') return today;
  const weekly = /^weekly:(\w{3})$/.exec(every);
  if (weekly) {
    const want = DAYS.indexOf(weekly[1] as (typeof DAYS)[number]);
    if (want < 0) throw new Error(`Not a schedule: ${every}`);
    const back = (new Date(day).getUTCDay() - want + 7) % 7;
    return dateOf(day - back * DAY_MS);
  }
  const monthly = /^monthly:(\d{1,2})$/.exec(every);
  if (monthly) {
    const nth = Number(monthly[1]);
    const date = new Date(day);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() - (date.getUTCDate() >= nth ? 0 : 1);
    return dateOf(Date.UTC(year, month, nth));
  }
  throw new Error(`Not a schedule: ${every}`);
}

/** The occurrence after `date`, for saying when a routine is next due. */
export function nextOccurrence(every: string, date: string): string {
  const day = Date.parse(`${date}T00:00:00Z`);
  if (every === 'daily') return dateOf(day + DAY_MS);
  if (every.startsWith('weekly:')) return dateOf(day + 7 * DAY_MS);
  const at = new Date(day);
  return dateOf(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()));
}

/** The `origin` of a routine's ticket for one occurrence. */
export function routineOrigin(name: string, date: string): string {
  return `routine:${name}/${date}`;
}
