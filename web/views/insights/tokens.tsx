/**
 * The tokens the work used (`insights.work`, D-176): each week's, stacked by model, and a row
 * for each model joining the chats and the headless runs. Tokens are what Claude Code's
 * transcript and the runs reported, never an estimate, and never turned into money (D-168).
 * The five series colours were checked with the palette validator; the light theme's amber
 * is faint on white, so the readout names every series and the numbers are a click away.
 */
import { useRef } from 'preact/hooks';
import { tokenAmount, tokenWord } from '../../lib/format.js';
import { dayLabel } from '../sprint/chart.js';
import { type Slots, slotsOf, stackPaths } from './chart.js';
import { type TokenColumn, tokenColumnsOf, type WorkReport } from './facts.js';
import { DateAxis, usePick, useSize, ValueAxis } from './plot.js';

function Swatch({ series }: { series: number }) {
  return (
    <svg class="chart-swatch" viewBox="0 0 8 8" aria-hidden="true">
      <rect class={`insights-series-${series + 1}`} x="0" y="0" width="8" height="8" rx="2" />
    </svg>
  );
}

export function Tokens({ report, days }: { report: WorkReport; days: number }) {
  const { tokens } = report;
  return (
    <section class="report-section" aria-labelledby="insights-tokens">
      <h2 class="report-heading" id="insights-tokens">
        Tokens
      </h2>
      {tokens.models.length === 0 ? (
        <p class="report-empty">
          No chat or run reported tokens in this time. A chat in Claude Code reports them at the end
          of each turn, and a headless run when it finishes.
        </p>
      ) : (
        <>
          <TokenWeeks report={report} />
          <ModelTable report={report} days={days} />
          <p class="insights-about">
            Tokens are as Claude Code and the runs reported them, by model, never an estimate. A
            ticket’s tokens are those of its chats and runs together.
          </p>
        </>
      )}
    </section>
  );
}

function TokenWeeks({ report }: { report: WorkReport }) {
  const { series, columns } = tokenColumnsOf(report.tokens);
  const box = useRef<SVGSVGElement>(null);
  const size = useSize(box);
  const max = Math.max(0, ...columns.map((column) => column.total));
  const slots: Slots = slotsOf(columns.length, max, size.width, size.height, 'columns');
  const { at, picked, handlers } = usePick(columns.length, box, slots);
  const shown: TokenColumn | undefined = columns[at];
  const total = columns.reduce((sum, column) => sum + column.total, 0);
  const summary = `Tokens each week by model: ${tokenWord(total)} over ${columns.length} weeks, most on ${series[0] ?? 'no model'}.`;

  return (
    <figure class="chart" aria-labelledby="tokens-title">
      <figcaption class="chart-head">
        <div class="chart-title-row">
          <h3 class="chart-title" id="tokens-title">
            Tokens each week
          </h3>
        </div>
        <p
          class="chart-readout"
          id="tokens-readout"
          aria-live={picked === undefined ? 'off' : 'polite'}
        >
          {shown === undefined ? null : (
            <>
              <span class="chart-day">Week of {dayLabel(shown.date)}</span>
              {series.map((name, index) => (
                <span key={name} class="chart-key">
                  {' '}
                  <Swatch series={index} />
                  <strong class="chart-value">{tokenAmount(shown.values[index] ?? 0)}</strong>{' '}
                  <span>{name}</span>
                </span>
              ))}
            </>
          )}
        </p>
      </figcaption>
      <svg
        ref={box}
        class="chart-plot"
        role="img"
        aria-label={summary}
        aria-describedby="tokens-readout"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys pick a week, as the pointer does.
        tabIndex={0}
        {...handlers}
      >
        {size.width === 0 ? null : (
          <>
            <ValueAxis slots={slots} format={tokenAmount} />
            <DateAxis
              slots={slots}
              dates={columns.map((column) => column.date)}
              width={size.width}
            />
            {columns.map((column, index) => (
              <g
                key={column.date}
                class={picked !== undefined && index !== at ? 'insights-column-quiet' : undefined}
              >
                {stackPaths(column.values, slots, index).map((segment) => (
                  <path
                    key={segment.series}
                    class={`insights-series-${segment.series + 1}`}
                    d={segment.path}
                  />
                ))}
              </g>
            ))}
          </>
        )}
      </svg>
      <p class="insights-chart-note">
        Each column is a week, from its Monday, by when the chat closed or the run finished.
      </p>
      <details class="report-numbers">
        <summary>Show the numbers</summary>
        <section
          class="insights-table-scroll"
          aria-labelledby="tokens-numbers-caption"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a phone scrolls the table sideways, and a keyboard must reach it to.
          tabIndex={0}
        >
          <table class="report-table">
            <caption class="visually-hidden" id="tokens-numbers-caption">
              Tokens each week by model
            </caption>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                {series.map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
                <th scope="col">All</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((column) => (
                <tr key={column.date}>
                  <th scope="row">{dayLabel(column.date)}</th>
                  {series.map((name, index) => (
                    <td key={name}>{(column.values[index] ?? 0).toLocaleString('en')}</td>
                  ))}
                  <td>{column.total.toLocaleString('en')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </details>
    </figure>
  );
}

function ModelTable({ report, days }: { report: WorkReport; days: number }) {
  return (
    <section
      class="insights-table-scroll"
      aria-labelledby="insights-tokens-caption"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a phone scrolls the table sideways, and a keyboard must reach it to.
      tabIndex={0}
    >
      <table class="report-table insights-even">
        <caption class="visually-hidden" id="insights-tokens-caption">
          Tokens on each agent and model over the last {days} days
        </caption>
        <thead>
          <tr>
            <th scope="col">Agent and model</th>
            <th scope="col">Chats</th>
            <th scope="col">Runs</th>
            <th scope="col">Input</th>
            <th scope="col">Output</th>
            <th scope="col">Cache read</th>
            <th scope="col">Cache write</th>
            <th scope="col">All</th>
          </tr>
        </thead>
        <tbody>
          {report.tokens.models.map((row) => (
            <tr key={row.model}>
              <th scope="row">{row.model}</th>
              <td>{row.chats}</td>
              <td>{row.runs}</td>
              <td>{tokenAmount(row.input)}</td>
              <td>{tokenAmount(row.output)}</td>
              <td>{tokenAmount(row.cache_read)}</td>
              <td>{tokenAmount(row.cache_write)}</td>
              <td>{tokenAmount(row.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
