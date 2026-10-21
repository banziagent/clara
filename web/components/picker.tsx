/**
 * A list to choose from by typing (docs/DESIGN.md, "Menu and popover"): type to filter, arrows
 * to move, Enter to choose, Escape to close. The palette and the status, assignee and priority
 * pickers are all this, as a combobox over a listbox, so a screen reader hears each choice.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CheckIcon, SearchIcon } from '../icons.js';
import { filterChoices } from '../lib/choices.js';
import type { Choice } from '../state/ui.js';
import { Dialog } from './dialog.js';

let pickers = 0;

/** Neighbouring choices of the same group, kept in order, each with its place in the list. */
function groups(choices: readonly Choice[]) {
  const runs: { group: string | undefined; items: { choice: Choice; index: number }[] }[] = [];
  choices.forEach((choice, index) => {
    const last = runs.at(-1);
    if (last !== undefined && last.group === choice.group) last.items.push({ choice, index });
    else runs.push({ group: choice.group, items: [{ choice, index }] });
  });
  return runs;
}

export function Picker({
  open,
  title,
  placeholder,
  choices,
  onClose,
  limit = 50,
  class: className,
}: {
  open: boolean;
  title: string;
  placeholder: string;
  choices: readonly Choice[];
  onClose(): void;
  limit?: number;
  class?: string;
}) {
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useMemo(() => `picker-${++pickers}`, []);

  const shown = useMemo(
    () => filterChoices(choices, typed).slice(0, limit),
    [choices, typed, limit],
  );

  // Only on opening: the choices change under an open picker when the board does, and what
  // was typed stays.
  useEffect(() => {
    if (!open) return;
    setTyped('');
    const current = choices.findIndex((choice) => choice.current === true);
    setActive(current === -1 ? 0 : current);
    queueMicrotask(() => input.current?.focus());
  }, [open]);

  useEffect(() => {
    if (active >= shown.length) setActive(Math.max(0, shown.length - 1));
  }, [shown.length, active]);

  useEffect(() => {
    list.current?.querySelector(`#${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, id]);

  const choose = (choice: Choice | undefined) => {
    if (choice === undefined) return;
    onClose();
    choice.run();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) {
      event.preventDefault();
      setActive((at) => (shown.length === 0 ? 0 : (at + 1) % shown.length));
    } else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) {
      event.preventDefault();
      setActive((at) => (shown.length === 0 ? 0 : (at - 1 + shown.length) % shown.length));
    } else if (event.key === 'Home' && typed === '') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && typed === '') {
      event.preventDefault();
      setActive(Math.max(0, shown.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(shown[active]);
    }
  };

  return (
    <Dialog
      open={open}
      label={title}
      onClose={onClose}
      size="md"
      class={`picker ${className ?? ''}`}
    >
      <div class="picker-search">
        <SearchIcon class="picker-search-icon" />
        <input
          ref={input}
          class="picker-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={shown.length === 0 ? undefined : `${id}-${active}`}
          aria-label={title}
          aria-autocomplete="list"
          autocomplete="off"
          spellcheck={false}
          placeholder={placeholder}
          value={typed}
          onInput={(event) => {
            setTyped(event.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </div>
      <div ref={list} class="picker-list" id={`${id}-list`} role="listbox" aria-label={title}>
        {shown.length === 0 ? (
          <p class="picker-empty">Nothing matches “{typed}”.</p>
        ) : (
          groups(shown).map(({ group, items }) => {
            const options = items.map(({ choice, index }) => (
              // The input keeps the keyboard and points at the active option
              // (aria-activedescendant), so an option takes only the pointer.
              // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox input handles keys.
              <div
                key={choice.id}
                id={`${id}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                class={index === active ? 'picker-option picker-option-active' : 'picker-option'}
                onPointerMove={() => setActive(index)}
                onClick={() => choose(choice)}
              >
                {choice.icon === undefined ? null : <span class="picker-icon">{choice.icon}</span>}
                <span class="picker-label">{choice.label}</span>
                {choice.hint === undefined ? null : <span class="picker-hint">{choice.hint}</span>}
                {choice.current === true ? (
                  <span class="picker-current">
                    <CheckIcon size={14} />
                    <span class="visually-hidden"> (current)</span>
                  </span>
                ) : null}
              </div>
            ));
            return group === undefined ? (
              options
            ) : (
              // A fieldset cannot sit inside a listbox; ARIA's group is what a listbox takes.
              // biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox.
              <div key={`g-${group}`} role="group" aria-label={group} class="picker-group">
                <div class="picker-group-title" aria-hidden="true">
                  {group}
                </div>
                {options}
              </div>
            );
          })
        )}
      </div>
    </Dialog>
  );
}
