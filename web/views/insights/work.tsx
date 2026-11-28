/**
 * How the work itself went (`insights.work`, D-168, D-176): how much finished work was sent back, how
 * long the work done waited in each status, how long each size of estimate took, how far the
 * last closed sprints moved from what they started with, what the chats on each model and
 * effort finished, and the tokens they used (D-176, in tokens.tsx). Every number is the
 * library's; this only lays them out. Tables, not charts, but for the tokens each week: a few
 * rows of percentiles read faster as numbers, and a screen reader reads them as they are.
 */
import type { CallError } from '../../client/types.js';
import { EmptyState, Skeleton } from '../../components/ui.js';
import { plural } from '../../lib/format.js';
import { canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import {
  chatPassWord,
  chatWords,
  scopeWord,
  tookWord,
  WAY_WORDS,
  type WorkReport,
  workFiguresOf,
} from './facts.js';
import { Tokens } from './tokens.js';

const STATUSES = Object.keys(WAY_WORDS) as (keyof typeof WAY_WORDS)[];

export function WorkPart({
  reading,
  days,
}: {
  reading: WorkReport | CallError | undefined;
  days: number;
}) {
  if (reading === undefined) {
    return (
      <section class="report-section insights-waiting-short" aria-busy="true">
        <Skeleton />
      </section>
    );
  }
  return (
    <>
      <section class="report-section" aria-labelledby="insights-work">
        <h2 class="report-heading" id="insights-work">
          How the work went <span class="report-count">the last {days} days</span>
        </h2>
        {isRefusal(reading) ? (
          <EmptyState title={reading.message}>{reading.hint}</EmptyState>
        ) : (
          <Went report={reading} />
        )}
      </section>
      {isRefusal(reading) ? null : <Scope report={reading} />}
      {isRefusal(reading) ? null : <Chats report={reading} days={days} />}
      {isRefusal(reading) ? null : <Tokens report={reading} days={days} />}
    </>
  );
}

function Went({ report }: { report: WorkReport }) {
  const shown = STATUSES.filter((status) => report.status_time[status].count > 0);
  return (
    <>
      <dl class="report-stats">
        {workFiguresOf(report).map((figure) => (
          <div key={figure.key} class="report-stat">
            <dt class="report-stat-label">{figure.label}</dt>
            <dd class="report-stat-value">{figure.value}</dd>
            <dd class="insights-note">{figure.note}</dd>
          </div>
        ))}
      </dl>
      {shown.length === 0 ? null : (
        <table class="report-table insights-even">
          <caption class="visually-hidden">Time the tickets done spent in each status</caption>
          <thead>
            <tr>
              <th scope="col">Time in each status</th>
              <th scope="col">Median</th>
              <th scope="col">85%</th>
              <th scope="col">95%</th>
              <th scope="col">Tickets</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((status) => {
              const spread = report.status_time[status];
              return (
                <tr key={status}>
                  <th scope="row">{WAY_WORDS[status]}</th>
                  <td>{tookWord(spread.p50)}</td>
                  <td>{tookWord(spread.p85)}</td>
                  <td>{tookWord(spread.p95)}</td>
                  <td>{spread.count}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {report.estimates.length === 0 ? null : (
        <table class="report-table insights-even">
          <caption class="visually-hidden">
            Time from first in progress to done for each estimate
          </caption>
          <thead>
            <tr>
              <th scope="col">Estimate against time</th>
              <th scope="col">Median</th>
              <th scope="col">85%</th>
              <th scope="col">95%</th>
              <th scope="col">Tickets</th>
            </tr>
          </thead>
          <tbody>
            {report.estimates.map((row) => (
              <tr key={row.points}>
                <th scope="row">{plural(row.points, 'point')}</th>
                <td>{tookWord(row.cycle_time.p50)}</td>
                <td>{tookWord(row.cycle_time.p85)}</td>
                <td>{tookWord(row.cycle_time.p95)}</td>
                <td>{row.cycle_time.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p class="insights-about">
        Times are for the tickets done in the window. An estimate is set against the time from the
        first move to in progress until done; tickets without points are left out.
      </p>
    </>
  );
}

function Scope({ report }: { report: WorkReport }) {
  if (report.sprints.length === 0) return null;
  return (
    <section class="report-section" aria-labelledby="insights-scope">
      <h2 class="report-heading" id="insights-scope">
        Sprint scope
      </h2>
      <table class="report-table">
        <caption class="visually-hidden">
          How far the last closed sprints moved from what they started with
        </caption>
        <thead>
          <tr>
            <th scope="col">Sprint</th>
            <th scope="col">Started with, at close</th>
            <th scope="col">Points done</th>
            <th scope="col">Handed back</th>
          </tr>
        </thead>
        <tbody>
          {report.sprints.map((sprint) => (
            <tr key={sprint.sprint}>
              <th scope="row">
                <a href={formatRoute({ view: 'sprint', sprint: sprint.sprint, params: {} })}>
                  {sprint.sprint}
                </a>{' '}
                {sprint.name}
              </th>
              <td>{scopeWord(sprint)}</td>
              <td>{sprint.done}</td>
              <td>{plural(sprint.returned, 'ticket')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Chats({ report, days }: { report: WorkReport; days: number }) {
  const changes = canChange(useClara());
  return (
    <section class="report-section" aria-labelledby="insights-chats">
      <h2 class="report-heading" id="insights-chats">
        Chats by model and effort
      </h2>
      {report.chats.length === 0 ? (
        <p class="report-empty">
          No chat on a ticket started or finished work in this time.
          {changes ? (
            <>
              {' '}
              Start one from a ticket’s page, or with <code>clara start &lt;id&gt;</code>.
            </>
          ) : null}
        </p>
      ) : (
        <>
          <section
            class="insights-table-scroll"
            aria-labelledby="insights-chats-caption"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a phone scrolls the table sideways, and a keyboard must reach it to.
            tabIndex={0}
          >
            <table class="report-table">
              <caption class="visually-hidden" id="insights-chats-caption">
                Chats on each model and effort over the last {days} days
              </caption>
              <thead>
                <tr>
                  <th scope="col">Model and effort</th>
                  <th scope="col">Chats</th>
                  <th scope="col">Done</th>
                  <th scope="col">First pass</th>
                  <th scope="col">Open, median</th>
                </tr>
              </thead>
              <tbody>
                {report.chats.map((row) => {
                  const { model, effort } = chatWords(row);
                  return (
                    <tr key={`${row.model ?? ''} ${row.effort ?? ''}`}>
                      <th scope="row">
                        {model}, {effort}
                      </th>
                      <td>{row.chats}</td>
                      <td>{row.done}</td>
                      <td>{chatPassWord(row)}</td>
                      <td>{tookWord(row.hours.p50)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p class="insights-about">
            A ticket counts for the model and effort of its last chat. The tokens its chats used are
            under Tokens.
          </p>
        </>
      )}
    </section>
  );
}
