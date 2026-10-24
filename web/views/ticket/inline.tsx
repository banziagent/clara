/**
 * Fields edited where they are shown (SPEC D7, "every field editable in place"). What is typed
 * stays the field's own until it is saved, with Enter or by leaving the field, or put back with
 * Escape. A change that arrives from elsewhere while someone is typing waits until they stop,
 * so it never takes a word from under them.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

export interface InlineInputProps {
  id: string;
  value: string;
  type?: 'text' | 'number' | 'date';
  placeholder?: string;
  class?: string;
  /** The field's name for assistive technology, when no `<label>` points at it. */
  label?: string;
  /** The id of the text that says more about the field. */
  describedBy?: string;
  min?: number;
  max?: number;
  step?: number | 'any';
  readOnly?: boolean;
  /** A `<datalist>` of suggestions. */
  list?: string;
  /** Empties the field once its value is saved, for a field that adds, such as a label. */
  clearOnSave?: boolean;
  /** Drawn as a field at all times, for a form such as the settings, not as text to point at. */
  framed?: boolean;
  /** Saves what was typed, trimmed; false when the board said no, which puts the field back. */
  onSave(value: string): Promise<boolean>;
}

export function InlineInput(props: InlineInputProps) {
  const [text, setText] = useState(props.value);
  const typing = useRef(false);
  // The value being saved, so leaving the field right after Enter does not save it twice.
  const saving = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!typing.current) setText(props.value);
  }, [props.value]);

  const commit = async () => {
    typing.current = false;
    const value = text.trim();
    if (value === props.value.trim() || value === saving.current) return;
    saving.current = value;
    const saved = await props.onSave(value);
    saving.current = undefined;
    if (typing.current) return;
    // A field that adds keeps a refused entry, to be put right rather than typed again.
    if (props.clearOnSave === true) {
      if (saved) setText('');
    } else if (!saved) setText(props.value);
  };

  return (
    <input
      id={props.id}
      class={[
        'input',
        props.framed === true ? 'input-sm' : 'input-inline',
        ...(props.class === undefined ? [] : [props.class]),
      ].join(' ')}
      type={props.type ?? 'text'}
      value={text}
      placeholder={props.placeholder}
      aria-label={props.label}
      aria-describedby={props.describedBy}
      min={props.min}
      max={props.max}
      step={props.step}
      readOnly={props.readOnly}
      list={props.list}
      autoComplete="off"
      spellcheck={props.type === undefined || props.type === 'text' ? false : undefined}
      onInput={(event) => {
        typing.current = true;
        setText(event.currentTarget.value);
      }}
      // A date is picked, not typed: it saves as soon as it is chosen.
      onChange={() => {
        if (props.type === 'date') void commit();
      }}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          void commit();
        } else if (event.key === 'Escape' && text !== props.value) {
          event.preventDefault();
          event.stopPropagation();
          typing.current = false;
          setText(props.value);
        }
      }}
    />
  );
}

export interface InlineSelectProps {
  id: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  label?: string;
  /** Saves the choice; false when the board said no, which puts the old one back. */
  onSave(value: string): Promise<boolean>;
}

/** A native select that saves the moment something is chosen. */
export function InlineSelect(props: InlineSelectProps) {
  return (
    <select
      id={props.id}
      class="select select-sm select-inline"
      value={props.value}
      disabled={props.disabled}
      aria-label={props.label}
      onChange={async (event) => {
        const select = event.currentTarget;
        const saved = await props.onSave(select.value);
        if (!saved) select.value = props.value;
      }}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
