/**
 * The command palette (`Ctrl K`, `⌘ K`): every view, every action and every ticket, found by
 * typing. It is the picker over a longer list, so it reads and moves the same way.
 */
import { useComputed } from '@preact/signals';
import { Picker } from '../components/picker.js';
import {
  CommandIcon,
  KeyboardIcon,
  MoonIcon,
  NeedsIcon,
  PlusIcon,
  StatusIcon,
  SunIcon,
} from '../icons.js';
import { statusLabel } from '../lib/format.js';
import type { Clara } from '../state/context.js';
import { canChange, useClara } from '../state/context.js';
import type { Choice } from '../state/ui.js';
import type { ViewEntry } from '../views/registry.js';

export function paletteChoices(clara: Clara, views: readonly ViewEntry[]): Choice[] {
  const { store, router, ui } = clara;
  const choices: Choice[] = [];
  const close = () => {
    ui.palette.value = false;
  };
  for (const view of views) {
    const Icon = view.icon;
    choices.push({
      id: `view-${view.name}`,
      label: `Go to ${view.title.toLowerCase()}`,
      keywords: view.name,
      group: 'Views',
      icon: <Icon />,
      current: router.route.value.view === view.name && router.route.value.ticket === undefined,
      run: () => router.go({ view: view.name, params: {} }),
    });
  }
  // A board that cannot be changed takes no new ticket, so the palette offers none.
  if (canChange(clara)) {
    choices.push({
      id: 'action-add',
      label: 'Add a ticket',
      keywords: 'new create',
      group: 'Actions',
      icon: <PlusIcon />,
      hint: 'c',
      run: () => {
        close();
        ui.creating.value = {};
      },
    });
  }
  choices.push(
    {
      id: 'action-light',
      label: 'Use the light theme',
      keywords: 'theme appearance',
      group: 'Actions',
      icon: <SunIcon />,
      current: ui.theme.value === 'light',
      run: () => {
        ui.theme.value = 'light';
      },
    },
    {
      id: 'action-dark',
      label: 'Use the dark theme',
      keywords: 'theme appearance',
      group: 'Actions',
      icon: <MoonIcon />,
      current: ui.theme.value === 'dark',
      run: () => {
        ui.theme.value = 'dark';
      },
    },
    {
      id: 'action-system',
      label: 'Use the system’s theme',
      keywords: 'theme appearance auto',
      group: 'Actions',
      icon: <CommandIcon />,
      current: ui.theme.value === 'system',
      run: () => {
        ui.theme.value = 'system';
      },
    },
    {
      id: 'action-shortcuts',
      label: 'Show keyboard shortcuts',
      keywords: 'keys help',
      group: 'Actions',
      icon: <KeyboardIcon />,
      hint: '?',
      run: () => {
        close();
        ui.shortcuts.value = true;
      },
    },
  );
  if (views.some((view) => view.name === 'needs')) {
    choices.push({
      id: 'action-needs',
      label: 'What needs you',
      keywords: 'inbox blocked review mentions',
      group: 'Actions',
      icon: <NeedsIcon />,
      hint: 'n',
      run: () => router.go({ view: 'needs', params: {} }),
    });
  }
  for (const card of store.cards.value) {
    choices.push({
      id: `ticket-${card.id}`,
      label: `${card.id} ${card.title}`,
      keywords: `${card.status} ${statusLabel(card.status)} ${card.labels.join(' ')}`,
      group: 'Tickets',
      icon: <StatusIcon status={card.status} />,
      hint: statusLabel(card.status),
      run: () => router.openTicket(card.id),
    });
  }
  return choices;
}

export function Palette({ views }: { views: readonly ViewEntry[] }) {
  const clara = useClara();
  const open = clara.ui.palette.value;
  const choices = useComputed(() => (clara.ui.palette.value ? paletteChoices(clara, views) : []));
  return (
    <Picker
      open={open}
      title="Command palette"
      placeholder="Go to a view, run an action or find a ticket…"
      choices={choices.value}
      limit={60}
      class="palette"
      onClose={() => {
        clara.ui.palette.value = false;
      }}
    />
  );
}

/** The status, assignee and priority pickers, opened by a card's menu or a key. */
export function PickerHost() {
  const { ui } = useClara();
  const request = ui.picker.value;
  return (
    <Picker
      open={request !== undefined}
      title={request?.title ?? ''}
      placeholder={request?.placeholder ?? ''}
      choices={request?.choices ?? []}
      onClose={() => {
        ui.picker.value = undefined;
      }}
    />
  );
}
