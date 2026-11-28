/**
 * The command palette (`Ctrl K`, `⌘ K`): every view, every action, every ticket and epic, the
 * sprints, the brain's notes and the sections of Settings, found by typing. It is the picker
 * over a longer list, so it reads and moves the same way.
 */
import { useComputed, useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { Picker } from '../components/picker.js';
import {
  CommandIcon,
  KeyboardIcon,
  MoonIcon,
  NeedsIcon,
  NoteIcon,
  PlusIcon,
  SettingsIcon,
  SprintIcon,
  StatusIcon,
  SunIcon,
} from '../icons.js';
import { statusLabel } from '../lib/format.js';
import type { Clara } from '../state/context.js';
import { canChange, useClara } from '../state/context.js';
import { isRefusal } from '../state/store.js';
import type { Choice } from '../state/ui.js';
import type { ViewEntry } from '../views/registry.js';
import { SETTINGS_SECTIONS } from '../views/settings/sections.js';
import { sprintsInOrder } from '../views/sprint/facts.js';

/** A note of the brain, as much of it as the palette needs. */
export interface PaletteNote {
  path: string;
  title: string;
  kind: string;
  virtual?: true;
}

const SPRINT_WORDS = { active: 'Active', planned: 'Planned', closed: 'Closed' } as const;

export function paletteChoices(
  clara: Clara,
  views: readonly ViewEntry[],
  notes: readonly PaletteNote[] = [],
): Choice[] {
  const has = (name: string) => views.some((view) => view.name === name);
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
    const epic = card.type === 'epic';
    choices.push({
      id: `ticket-${card.id}`,
      label: `${card.id} ${card.title}`,
      keywords: `${epic ? 'epic ' : ''}${card.status} ${statusLabel(card.status)} ${card.labels.join(' ')}`,
      group: epic ? 'Epics' : 'Tickets',
      icon: <StatusIcon status={card.status} />,
      hint: statusLabel(card.status),
      run: () => router.openTicket(card.id),
    });
  }
  if (has('sprint')) {
    // In the order the sprint page lists them: the active one, then the planned, then the closed.
    for (const sprint of sprintsInOrder(store.board.value?.sprints ?? [])) {
      choices.push({
        id: `sprint-${sprint.id}`,
        label: `${sprint.id} ${sprint.name}`,
        keywords: `sprint ${sprint.status}`,
        group: 'Sprints',
        icon: <SprintIcon />,
        hint: SPRINT_WORDS[sprint.status],
        run: () => router.go({ view: 'sprint', sprint: sprint.id, params: {} }),
      });
    }
  }
  if (has('brain')) {
    // A ticket is already listed as a ticket, and a page the board makes has no file to open.
    for (const note of notes) {
      if (note.kind === 'ticket' || note.virtual === true) continue;
      choices.push({
        id: `note-${note.path}`,
        label: note.title,
        keywords: `note ${note.kind} ${note.path}`,
        group: 'Notes',
        icon: <NoteIcon />,
        hint: note.kind,
        run: () => router.go({ view: 'brain', params: { note: note.path } }),
      });
    }
  }
  if (has('settings')) {
    for (const section of SETTINGS_SECTIONS) {
      choices.push({
        id: `setting-${section.id}`,
        label: `Settings: ${section.title}`,
        keywords: `settings ${section.keywords}`,
        group: 'Settings',
        icon: <SettingsIcon />,
        run: () => router.go({ view: 'settings', params: { section: section.id } }),
      });
    }
  }
  return choices;
}

export function Palette({ views }: { views: readonly ViewEntry[] }) {
  const clara = useClara();
  const open = clara.ui.palette.value;
  const notes = useSignal<readonly PaletteNote[]>([]);
  const hasBrain = views.some((view) => view.name === 'brain');
  // The notes are read each time the palette opens, since the board does not hold them.
  useEffect(() => {
    if (!open || !hasBrain) return;
    let live = true;
    void clara.store.read<{ notes: PaletteNote[] }>('brain.map', {}).then((answer) => {
      if (live && !isRefusal(answer)) notes.value = answer.notes;
    });
    return () => {
      live = false;
    };
  }, [open, hasBrain, clara, notes]);
  const choices = useComputed(() =>
    clara.ui.palette.value ? paletteChoices(clara, views, notes.value) : [],
  );
  return (
    <Picker
      open={open}
      title="Command palette"
      placeholder="Go to a view, run an action, or find a ticket, sprint or note…"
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
