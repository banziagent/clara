/**
 * The views this build has (web/views/registry.ts says what an entry holds). A view joins this
 * list once it is built and tested; until then the sidebar, the palette and `g` do not offer it.
 */

import { lazy } from '../components/lazy.js';
import {
  ActivityIcon,
  BacklogIcon,
  BoardIcon,
  DocsIcon,
  GraphIcon,
  HomeIcon,
  IdeaIcon,
  InsightsIcon,
  NeedsIcon,
  ReviewIcon,
  RunsIcon,
  SettingsIcon,
  SprintIcon,
} from '../icons.js';
import { BacklogView } from './backlog/backlog.js';
import { BoardView } from './board/board.js';
import { NeedsView } from './needs/needs.js';
import type { ViewEntry } from './registry.js';

/** Fetched the first time it is shown: its charts are not needed to work the board. */
const InsightsView = lazy(() => import('./insights/insights.js').then((m) => m.InsightsView));
/** Fetched the first time it is shown, with the layout it draws by. */
const GraphView = lazy(() => import('./graph/graph.js').then((m) => m.GraphView));
/** Fetched the first time it is shown: only a board in a workspace has it. */
const HomeView = lazy(() => import('./home/home.js').then((m) => m.HomeView));
/** Fetched the first time it is shown: reading notes is not needed to work the board. */
const DocsView = lazy(() => import('./docs/docs.js').then((m) => m.DocsView));

/** Fetched the first time it is shown, like every page that is not the board's own. */
const SprintView = lazy(() => import('./sprint/sprint.js').then((m) => m.SprintView));
const ReviewView = lazy(() => import('./review/review.js').then((m) => m.ReviewView));
const RunsView = lazy(() => import('./runs/runs.js').then((m) => m.RunsView));
const ActivityView = lazy(() => import('./activity/activity.js').then((m) => m.ActivityView));
const IdeaView = lazy(() => import('./idea/idea.js').then((m) => m.IdeaView));
const SettingsView = lazy(() => import('./settings/settings.js').then((m) => m.SettingsView));

export const BUILT_VIEWS: readonly ViewEntry[] = [
  {
    name: 'home',
    title: 'Home',
    icon: HomeIcon,
    component: HomeView,
    filter: false,
    listed: true,
    workspace: true,
  },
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
    name: 'graph',
    title: 'Graph',
    icon: GraphIcon,
    component: GraphView,
    filter: false,
    listed: true,
  },
  {
    name: 'review',
    title: 'Review',
    icon: ReviewIcon,
    component: ReviewView,
    filter: false,
    listed: true,
  },
  {
    name: 'runs',
    title: 'Runs',
    icon: RunsIcon,
    component: RunsView,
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
    name: 'docs',
    title: 'Docs',
    icon: DocsIcon,
    component: DocsView,
    filter: false,
    listed: true,
  },
  {
    name: 'insights',
    title: 'Insights',
    icon: InsightsIcon,
    component: InsightsView,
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

/**
 * The views a snapshot of the board can show (D-132). The rest need a server or someone on
 * the board: review reads a branch's changes, runs and the idea view start and steer agents,
 * settings changes the board, and what needs you is asked for the person signed in.
 */
export const SNAPSHOT_VIEWS: readonly ViewEntry[] = BUILT_VIEWS.filter((view) =>
  ['board', 'backlog', 'sprint', 'graph', 'activity', 'docs', 'insights'].includes(view.name),
);
