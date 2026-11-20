/**
 * The board's routines (D14), read-only, in a chunk of its own so the settings page does not
 * carry it on the first load. Routines are written in `.clara/config.json` and made into tickets
 * by `clara work`, the Action's `routines` mode or `clara routine run`, never by this page: it
 * shows what each is due and which ticket it has, read again whenever the board changes.
 */
import { useEffect, useState } from 'preact/hooks';
import type { Clara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { Section } from './parts.js';

/** A routine as `routine.list` gives it. */
interface Routine {
  name: string;
  title: string;
  every: string;
  occurrence: string;
  next: string;
  ticket: string | null;
}

const DAYS: Record<string, string> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};

/** A schedule in words: `weekly:mon` is "Every Monday". */
export function scheduleWords(every: string): string {
  if (every === 'daily') return 'Every day';
  const [kind, value = ''] = every.split(':');
  if (kind === 'weekly') return `Every ${DAYS[value] ?? value}`;
  const n = Number(value);
  const nth =
    n % 10 === 1 && n !== 11
      ? 'st'
      : n % 10 === 2 && n !== 12
        ? 'nd'
        : n % 10 === 3 && n !== 13
          ? 'rd'
          : 'th';
  return `On the ${n}${nth} of each month`;
}

export function Routines({ clara }: { clara: Clara }) {
  const { store } = clara;
  const [routines, setRoutines] = useState<Routine[] | undefined>();
  // Read again when the settings change, or a ticket is made: either can change what is due.
  const board = store.board.value;
  useEffect(() => {
    let live = true;
    void store.read<{ routines: Routine[] }>('routine.list').then((answer) => {
      if (live) setRoutines(isRefusal(answer) ? [] : answer.routines);
    });
    return () => {
      live = false;
    };
  }, [store, board]);

  return (
    <Section
      id="settings-routines"
      title="Routines"
      intro={
        <>
          Tickets made on a schedule, one for each time a routine is due. They are written in{' '}
          <code>.clara/config.json</code>, under <code>routines</code>, and made by{' '}
          <code>clara work</code>, the GitHub Action or <code>clara routine run</code>.
        </>
      }
    >
      {routines === undefined ? null : routines.length === 0 ? (
        <p class="settings-empty">No routines yet.</p>
      ) : (
        <ul class="settings-list">
          {routines.map((routine) => (
            <li key={routine.name} class="settings-item settings-routine">
              <span class="settings-item-name">{routine.title}</span>
              <span class="settings-item-note">
                {scheduleWords(routine.every)}, as <code>{routine.name}</code>. Next due{' '}
                {routine.next}.
              </span>
              {routine.ticket === null ? (
                <span class="settings-routine-due">Due {routine.occurrence}, no ticket yet</span>
              ) : (
                <a
                  class="settings-routine-ticket"
                  href={formatRoute({ view: 'settings', params: {}, ticket: routine.ticket })}
                >
                  {routine.ticket}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
