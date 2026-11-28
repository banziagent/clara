/**
 * The graph's settings panel, as Obsidian's (D-170): filters, how the graph is drawn, and the
 * forces that lay it out, each a native control with its name, so the panel works from the
 * keyboard and reads to a screen reader. A change shows in the graph at once.
 */
import type { ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';
import { ChevronDownIcon, ChevronRightIcon, ReplayIcon } from '../../icons.js';
import { plural } from '../../lib/format.js';
import type { GraphFilters } from './facts.js';
import { FORCE_RANGES, type Forces } from './force.js';
import { DISPLAY_RANGES, type Display, type GraphSettings, isDefault } from './settings.js';

function Part({ title, children }: { title: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(true);
  return (
    <section class="brain-set-part">
      <h3 class="brain-set-head">
        <button
          type="button"
          class="brain-set-fold"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {title}
        </button>
      </h3>
      {open ? <div class="brain-set-body">{children}</div> : null}
    </section>
  );
}

function Toggle(props: { label: string; checked: boolean; onChange(next: boolean): void }) {
  return (
    <label class="brain-set-row brain-set-toggle">
      <span>{props.label}</span>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange((event.currentTarget as HTMLInputElement).checked)}
      />
    </label>
  );
}

function Slider(props: {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  shown: string;
  onChange(next: number): void;
}) {
  // The label names the slider by its id: wrapped round both, it would name the value shown
  // above the slider instead, since an output can be labelled too.
  const id = useId();
  return (
    <div class="brain-set-row brain-set-slider">
      <span class="brain-set-name">
        <label for={id}>{props.label}</label>
        <output class="brain-set-value" for={id}>
          {props.shown}
        </output>
      </span>
      <input
        id={id}
        type="range"
        min={props.range.min}
        max={props.range.max}
        step={props.range.step}
        value={props.value}
        aria-valuetext={props.shown}
        onInput={(event) => props.onChange(Number((event.currentTarget as HTMLInputElement).value))}
      />
    </div>
  );
}

const share = (value: number, range: { min: number; max: number }) =>
  `${Math.round(((value - range.min) / (range.max - range.min)) * 100)}%`;
const times = (value: number) => `${value.toFixed(1)}×`;

export interface GraphPanelProps {
  settings: GraphSettings;
  onChange(next: GraphSettings): void;
  onReset(): void;
  /** Plays the notes coming out of the centre again; none when motion is reduced. */
  onReplay: (() => void) | undefined;
  onClose(): void;
}

export function GraphPanel({ settings, onChange, onReset, onReplay, onClose }: GraphPanelProps) {
  const filters = (change: Partial<GraphFilters>) =>
    onChange({ ...settings, filters: { ...settings.filters, ...change } });
  const display = (change: Partial<Display>) =>
    onChange({ ...settings, display: { ...settings.display, ...change } });
  const forces = (change: Partial<Forces>) =>
    onChange({ ...settings, forces: { ...settings.forces, ...change } });
  const { filters: f, display: d, forces: p } = settings;
  return (
    <section
      class="brain-set"
      aria-label="Graph settings"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <Part title="Filters">
        <Toggle label="Done tickets" checked={f.done} onChange={(done) => filters({ done })} />
        <Toggle
          label="Notes with no links"
          checked={f.orphans}
          onChange={(orphans) => filters({ orphans })}
        />
        <Toggle
          label="Notes not written yet"
          checked={f.unwritten}
          onChange={(unwritten) => filters({ unwritten })}
        />
      </Part>
      <Part title="Display">
        <Toggle label="Arrows" checked={d.arrows} onChange={(arrows) => display({ arrows })} />
        <Slider
          label="Names from zoom"
          value={d.textAt}
          range={DISPLAY_RANGES.textAt}
          shown={times(d.textAt)}
          onChange={(textAt) => display({ textAt })}
        />
        <Slider
          label="Note size"
          value={d.size}
          range={DISPLAY_RANGES.size}
          shown={times(d.size)}
          onChange={(size) => display({ size })}
        />
        <Slider
          label="Line thickness"
          value={d.thickness}
          range={DISPLAY_RANGES.thickness}
          shown={times(d.thickness)}
          onChange={(thickness) => display({ thickness })}
        />
        {onReplay === undefined ? null : (
          <button type="button" class="brain-set-action" onClick={onReplay}>
            <ReplayIcon />
            Play the opening again
          </button>
        )}
      </Part>
      <Part title="Forces">
        <Slider
          label="Centre force"
          value={p.centre}
          range={FORCE_RANGES.centre}
          shown={share(p.centre, FORCE_RANGES.centre)}
          onChange={(centre) => forces({ centre })}
        />
        <Slider
          label="Repel force"
          value={p.repel}
          range={FORCE_RANGES.repel}
          shown={share(p.repel, FORCE_RANGES.repel)}
          onChange={(repel) => forces({ repel })}
        />
        <Slider
          label="Link force"
          value={p.link}
          range={FORCE_RANGES.link}
          shown={share(p.link, FORCE_RANGES.link)}
          onChange={(link) => forces({ link })}
        />
        <Slider
          label="Link distance"
          value={p.distance}
          range={FORCE_RANGES.distance}
          shown={`${Math.round(p.distance)}`}
          onChange={(distance) => forces({ distance })}
        />
      </Part>
      <div class="brain-set-foot">
        {Object.keys(settings.pins).length === 0 ? null : (
          <button
            type="button"
            class="brain-set-action"
            onClick={() => onChange({ ...settings, pins: {} })}
          >
            Unpin {plural(Object.keys(settings.pins).length, 'note')}
          </button>
        )}
        <button
          type="button"
          class="brain-set-action"
          disabled={isDefault(settings)}
          onClick={onReset}
        >
          Restore defaults
        </button>
      </div>
    </section>
  );
}
