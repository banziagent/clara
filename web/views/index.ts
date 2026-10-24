/**
 * The views this build has (web/views/registry.ts says what an entry holds). A view joins this
 * list once it is built and tested; until then the sidebar, the palette and `g` do not offer it.
 */
import {
  ActivityIcon,
  BacklogIcon,
  BoardIcon,
  IdeaIcon,
  NeedsIcon,
  SettingsIcon,
  SprintIcon,
} from '../icons.js';
import { ActivityView } from './activity/activity.js';
import { BacklogView } from './backlog/backlog.js';
import { BoardView } from './board/board.js';
import { IdeaView } from './idea/idea.js';
import { NeedsView } from './needs/needs.js';
import type { ViewEntry } from './registry.js';
import { SettingsView } from './settings/settings.js';
import { SprintView } from './sprint/sprint.js';

export const BUILT_VIEWS: readonly ViewEntry[] = [
  {
    name: 'board',
    title: 'Board',
    icon: BoardIcon,
    component: BoardView,
    filter: true,
    listed: true,
  },
  {
    name: 'backlog',
    title: 'Backlog',
    icon: BacklogIcon,
    component: BacklogView,
    filter: true,
    listed: true,
  },
  {
    name: 'sprint',
    title: 'Sprint',
    icon: SprintIcon,
    component: SprintView,
    filter: false,
    listed: true,
  },
  {
    name: 'activity',
    title: 'Activity',
    icon: ActivityIcon,
    component: ActivityView,
    filter: false,
    listed: true,
  },
  {
    name: 'idea',
    title: 'Idea',
    icon: IdeaIcon,
    component: IdeaView,
    filter: false,
    listed: true,
  },
  {
    name: 'settings',
    title: 'Settings',
    icon: SettingsIcon,
    component: SettingsView,
    filter: false,
    listed: true,
  },
  {
    name: 'needs',
    title: 'Needs you',
    icon: NeedsIcon,
    component: NeedsView,
    filter: false,
    listed: false,
  },
];
