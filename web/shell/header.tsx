/**
 * Over every view: its title, its filter, what needs you and the way to the palette
 * (docs/DESIGN.md, "Layout"). The filter is the query language, kept in the address so a
 * filtered board can be linked.
 */
import { useSignalEffect } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, Kbd } from '../components/ui.js';
import { MenuIcon, NeedsIcon, PlusIcon, SearchIcon } from '../icons.js';
import { useClara } from '../state/context.js';
import { formatRoute } from '../state/router.js';
import type { ViewEntry } from '../views/registry.js';

/** How long the filter waits after the last key before it asks the board. */
const SETTLE_MS = 200;

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

function Filter() {
  const { router, ui } = useClara();
  const query = router.route.value.params.q ?? '';
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Another view, or the palette, set the filter: show what it set.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(query);
  }, [query]);

  useSignalEffect(() => {
    if (ui.filterFocus.value === 0) return;
    input.current?.focus();
    input.current?.select();
  });

  const send = (value: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => router.setParams({ q: value.trim() }), SETTLE_MS);
  };

  return (
    <search class="filter">
      <SearchIcon class="filter-icon" />
      <input
        ref={input}
        class="filter-input"
        type="search"
        aria-label="Filter tickets with a query"
        placeholder="Filter, as in status:todo assignee:me"
        spellcheck={false}
        autoComplete="off"
        value={text}
        onInput={(event) => {
          setText(event.currentTarget.value);
          send(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            if (text === '') event.currentTarget.blur();
            else {
              setText('');
              send('');
            }
          } else if (event.key === 'Enter') {
            clearTimeout(timer.current);
            router.setParams({ q: text.trim() });
          }
        }}
      />
      {query === '' ? <Kbd>/</Kbd> : null}
    </search>
  );
}

function Counter({ views }: { views: readonly ViewEntry[] }) {
  const { store } = useClara();
  const count = store.needsCount.value;
  if (count === 0 || !views.some((view) => view.name === 'needs')) return null;
  return (
    <a
      class="counter"
      href={formatRoute({ view: 'needs', params: {} })}
      aria-label={count === 1 ? '1 ticket needs you' : `${count} tickets need you`}
    >
      <NeedsIcon size={14} />
      <span>{count}</span>
    </a>
  );
}

export function Header({ views }: { views: readonly ViewEntry[] }) {
  const { router, ui } = useClara();
  const route = router.route.value;
  const view = views.find((entry) => entry.name === route.view) ?? views[0];
  return (
    <header class="header">
      <Button
        kind="quiet"
        class="menu-button"
        icon={<MenuIcon />}
        aria-label="Views"
        onClick={() => {
          ui.nav.value = true;
        }}
      />
      <h1 class="header-title">{view?.title}</h1>
      {view?.filter === true ? <Filter key={view.name} /> : <div class="header-space" />}
      <div class="header-end">
        <Counter views={views} />
        <button
          type="button"
          class="palette-hint"
          onClick={() => {
            ui.palette.value = true;
          }}
        >
          <SearchIcon size={14} />
          <span class="palette-hint-text">Jump to…</span>
          <span class="palette-hint-keys" aria-hidden="true">
            <Kbd>{MAC ? '⌘' : 'Ctrl'}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <Button
          kind="primary"
          size="sm"
          icon={<PlusIcon size={14} />}
          aria-label="Add ticket"
          onClick={() => {
            ui.creating.value = {};
          }}
        >
          <span class="add-label">Add ticket</span>
        </Button>
      </div>
    </header>
  );
}
