/**
 * The small parts every view is made of (docs/DESIGN.md, "Components"). Their look lives in
 * `styles/app.css`, keyed by class; every colour and size there is a token.
 */
import type { ButtonHTMLAttributes, ComponentChildren, Ref } from 'preact';
import { actorName, fullTime, initials, isAgent, relativeTime } from '../lib/format.js';
import { hueOf } from '../lib/hue.js';

type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-filled';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size' | 'ref'> & {
  kind?: ButtonKind;
  size?: 'sm' | 'md';
  icon?: ComponentChildren;
  /** Preact 11 hands a function component its `ref` as a prop. */
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  kind = 'secondary',
  size = 'md',
  icon,
  class: className,
  children,
  type,
  ref,
  ...rest
}: ButtonProps) {
  const classes = ['button', `button-${kind}`, `button-${size}`];
  if (children === undefined || children === null) classes.push('button-icon-only');
  if (typeof className === 'string') classes.push(className);
  return (
    <button ref={ref} type={type ?? 'button'} class={classes.join(' ')} {...rest}>
      {icon}
      {children === undefined || children === null ? null : <span>{children}</span>}
    </button>
  );
}

/** A key in a hint. */
export function Kbd({ children }: { children: ComponentChildren }) {
  return <kbd class="kbd">{children}</kbd>;
}

/** A label: an outline, never a colour. */
export function Chip({ children, title }: { children: ComponentChildren; title?: string }) {
  return (
    <span class="chip" title={title}>
      {children}
    </span>
  );
}

/**
 * Who holds a ticket. A person is a circle with initials; an agent is a rounded square with its
 * first letter in its own hue, so the two differ by shape as well as colour.
 */
export function Mark({ actor, size = 'md' }: { actor: string; size?: 'sm' | 'md' | 'lg' }) {
  const agent = isAgent(actor);
  const name = actorName(actor);
  return (
    <span
      class={`mark mark-${size} ${agent ? `mark-agent hue-${hueOf(name)}` : 'mark-person'}`}
      title={agent ? `${name} (agent)` : name}
      data-initials={initials(actor)}
      aria-hidden="true"
    />
  );
}

/** A mark with the name beside it, for places with room. */
export function Actor({ actor }: { actor: string }) {
  return (
    <span class="actor">
      <Mark actor={actor} size="sm" />
      <span class="actor-name">{actorName(actor)}</span>
      {isAgent(actor) ? <span class="visually-hidden"> (agent)</span> : null}
    </span>
  );
}

/**
 * The shape of a part of the page while its reading is on the way: grey bars, shown only
 * after a moment so a quick answer never flashes them. The place around it carries
 * `aria-busy`; the bars themselves are hidden from screen readers.
 */
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div class="skeleton" aria-hidden="true">
      {Array.from({ length: rows }, (_, row) => (
        <span key={row} class="skeleton-row" />
      ))}
    </div>
  );
}

/** One sentence on what the view is for and one thing to do next; never an illustration. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ComponentChildren;
  action?: ComponentChildren;
}) {
  return (
    <div class="empty">
      <p class="empty-title">{title}</p>
      {children === undefined ? null : <p class="empty-text">{children}</p>}
      {action === undefined ? null : <div class="empty-action">{action}</div>}
    </div>
  );
}

/** A labelled field: the label above, a hint or an error below, tied together for readers. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ComponentChildren;
}) {
  return (
    <div class={error === undefined ? 'field' : 'field field-error'}>
      <label class="field-label" for={id}>
        {label}
      </label>
      {children}
      {error === undefined ? (
        hint === undefined ? null : (
          <p class="field-hint" id={`${id}-hint`}>
            {hint}
          </p>
        )
      ) : (
        <p class="field-message" id={`${id}-hint`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Text only screen readers hear. */
export function Hidden({ children }: { children: ComponentChildren }) {
  return <span class="visually-hidden">{children}</span>;
}

/** The time something happened: relative when recent, the full time on hover. */
export function Time({ iso, now }: { iso: string; now: number }) {
  return (
    <time dateTime={iso} title={fullTime(iso)}>
      {relativeTime(iso, now)}
    </time>
  );
}
