/**
 * The project templates `clara init --template` starts a board from (D14). Each is data: the
 * settings a kind of project tends to want, the ticket templates it writes into
 * `.clara/templates`, saved views, and, for a hackathon, the work itself. They are kept in the
 * code rather than fetched, so starting a board never reaches the network, and a template is
 * only a starting point: everything it writes is an ordinary file a person can change.
 *
 * None of them touches the checks or the setup commands: those are proposed from the project's
 * own scripts and need a person's trust before they run (D8), and a template cannot know them.
 */
import type { Config, Priority, TicketTemplate, TicketType, View } from '../model/types.js';

export const PROJECT_TEMPLATE_NAMES = ['web', 'library', 'cli', 'hackathon'] as const;
export type ProjectTemplateName = (typeof PROJECT_TEMPLATE_NAMES)[number];

/** One ticket a template starts the board with. */
export interface StarterTicket {
  title: string;
  type: TicketType;
  priority: Priority;
  points?: number;
  labels: string[];
  description: string;
  criteria: string[];
  /** The tickets, by their place in this list from 0, that must be done first. */
  depends_on: number[];
}

export interface ProjectTemplate {
  name: ProjectTemplateName;
  /** One line for the help and the summary `init` prints. */
  summary: string;
  /** The settings it changes from the defaults. */
  config: Pick<Config, 'wip_limits'> & Partial<Pick<Config, 'stale_after_minutes'>>;
  /** Ticket templates, written to `templates/<name>.md`. */
  templates: Omit<TicketTemplate, 'extra'>[];
  /** Saved views, written to `views/<name>.json`. */
  views: Omit<View, 'extra'>[];
  /** An epic and the stories under it, created on the new board. */
  starter?: { epic: Omit<StarterTicket, 'depends_on'>; stories: StarterTicket[] };
}

const CHORE: Omit<TicketTemplate, 'extra'> = {
  name: 'chore',
  type: 'chore',
  priority: 'p3',
  labels: ['maintenance'],
  body: [
    'What needs doing and why now: a dependency to update, a warning to clear, a script to tidy.',
    '',
    '## Acceptance criteria',
    '',
    '- [ ] The checks pass as they did before',
    '- [ ] Nothing a user sees changes',
  ].join('\n'),
};

const BUGS_VIEW: Omit<View, 'extra'> = {
  name: 'bugs',
  query: 'type:bug is:open sort:-priority,rank',
  layout: 'list',
};

const WEB: ProjectTemplate = {
  name: 'web',
  summary: 'A web app: bug reports with the browser, features as user stories.',
  config: { wip_limits: { in_progress: 4, in_review: 3 } },
  templates: [
    {
      name: 'bug',
      type: 'bug',
      priority: 'p1',
      labels: [],
      body: [
        'What goes wrong, in a sentence or two.',
        '',
        '## Steps to reproduce',
        '',
        'The page to start on, then each click or key press, in order.',
        '',
        '## Expected and actual',
        '',
        'What should have happened, and what happened instead. A screenshot helps.',
        '',
        '## Browser and device',
        '',
        'The browser and its version, the operating system, and the screen size if it matters.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] The steps above no longer show the problem',
        '- [ ] A test covers the case',
      ].join('\n'),
    },
    {
      name: 'feature',
      type: 'story',
      priority: 'p2',
      labels: [],
      body: [
        'As a (kind of user), I want (something), so that (a reason).',
        '',
        '## Design',
        '',
        'A link to the design, or a sketch of the screens and what they show.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] Works at phone width as well as on a desktop',
        '- [ ] Can be done with the keyboard alone, and reads well with a screen reader',
        '- [ ] Shows a clear message when it fails',
      ].join('\n'),
    },
    CHORE,
  ],
  views: [BUGS_VIEW],
};

const LIBRARY: ProjectTemplate = {
  name: 'library',
  summary: 'A library: bug reports with a minimal example, features as API changes.',
  config: { wip_limits: { in_progress: 3, in_review: 2 } },
  templates: [
    {
      name: 'bug',
      type: 'bug',
      priority: 'p1',
      labels: [],
      body: [
        'What goes wrong, in a sentence or two.',
        '',
        '## Minimal example',
        '',
        'The shortest code that shows the problem, and the version of the library it runs against.',
        '',
        '## Expected and actual',
        '',
        'What the code should return or throw, and what it does instead.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] The example above works',
        '- [ ] A test covers the case',
        '- [ ] The changelog mentions the fix',
      ].join('\n'),
    },
    {
      name: 'feature',
      type: 'story',
      priority: 'p2',
      labels: ['api'],
      body: [
        'What callers can do once this is in, and why they need it.',
        '',
        '## API',
        '',
        'The new or changed signatures, with a short example of a call.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] Exported from the package entry point, with types',
        '- [ ] Documented, with an example',
        '- [ ] Existing callers keep working, or the changelog says how to move',
        '- [ ] Covered by tests',
      ].join('\n'),
    },
    CHORE,
  ],
  views: [BUGS_VIEW],
};

const CLI: ProjectTemplate = {
  name: 'cli',
  summary: 'A command-line tool: bug reports with the command and its output, features as usage.',
  config: { wip_limits: { in_progress: 3, in_review: 2 } },
  templates: [
    {
      name: 'bug',
      type: 'bug',
      priority: 'p1',
      labels: [],
      body: [
        'What goes wrong, in a sentence or two.',
        '',
        '## Command',
        '',
        'The exact command, the folder it ran in, the version of the tool and the operating system.',
        '',
        '## Output',
        '',
        'What it printed, and its exit code. What it should have printed instead.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] The command above does what is expected',
        '- [ ] A test runs the command and checks its output',
      ].join('\n'),
    },
    {
      name: 'feature',
      type: 'story',
      priority: 'p2',
      labels: ['command'],
      body: [
        'What a user can do once this is in, and why they need it.',
        '',
        '## Usage',
        '',
        'The command or flag as a user types it, and what it prints.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] `--help` describes it, with an example',
        '- [ ] It exits non-zero, with a message saying what to do, when it fails',
        '- [ ] Its output can be read by a script as well as a person',
      ].join('\n'),
    },
    CHORE,
  ],
  views: [BUGS_VIEW],
};

const HACKATHON: ProjectTemplate = {
  name: 'hackathon',
  summary: 'A 48-hour build: small tickets, an epic with the path to a demo, a short stale timer.',
  // Everyone works at once over a weekend, so the limit is generous, and an hour without a
  // word on a ticket is already worth a look.
  config: { wip_limits: { in_progress: 6 }, stale_after_minutes: 60 },
  templates: [
    {
      name: 'bug',
      type: 'bug',
      priority: 'p1',
      labels: [],
      body: [
        'What goes wrong, and whether it breaks the demo.',
        '',
        '## Steps to reproduce',
        '',
        'What to click or run, in order.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] The demo path works again',
      ].join('\n'),
    },
    {
      name: 'feature',
      type: 'story',
      priority: 'p1',
      points: 2,
      labels: [],
      body: [
        'What it lets the demo show, in a sentence.',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] Works on the deployed build, not only on a laptop',
        '- [ ] Fits in the demo without explaining',
      ].join('\n'),
    },
    { ...CHORE, priority: 'p2', labels: [] },
  ],
  views: [{ name: 'demo', query: 'label:demo is:open', layout: 'board' }],
  starter: {
    epic: {
      title: 'Ship the hackathon build',
      type: 'epic',
      priority: 'p0',
      labels: ['demo'],
      description:
        'Everything between the opening talk and the judging, in the order it must happen: an idea, a working core, a deployed build and a demo that lands.',
      criteria: [
        'The judges can open the build at a public link',
        'The demo runs in the time allowed',
      ],
    },
    stories: [
      {
        title: 'Agree on the idea and the demo path',
        type: 'spike',
        priority: 'p0',
        points: 1,
        labels: ['demo'],
        description:
          'Pick one problem and write the three or four steps the demo will show. Everything else waits until after the judging.',
        criteria: [
          'The idea fits in one sentence',
          'The demo steps are written in this ticket',
          'Each person knows which part is theirs',
        ],
        depends_on: [],
      },
      {
        title: 'Set up the repository, the checks and a deploy',
        type: 'chore',
        priority: 'p0',
        points: 2,
        labels: [],
        description:
          'A repository everyone can push to, checks that run in a minute, and a deploy of an empty page, so shipping is never the last-minute problem.',
        criteria: ['Everyone can clone, run and push', 'A push to main deploys to a public link'],
        depends_on: [0],
      },
      {
        title: 'Build the core feature end to end',
        type: 'story',
        priority: 'p0',
        points: 5,
        labels: ['demo'],
        description:
          'The one thing the idea promises, working from the first click to the result, however rough it looks.',
        criteria: ['The core of the idea works from start to finish on the deployed build'],
        depends_on: [1],
      },
      {
        title: 'Make the demo path work with real data',
        type: 'story',
        priority: 'p1',
        points: 3,
        labels: ['demo'],
        description:
          'Walk the demo steps with the data the judges will see, and fix whatever breaks or looks empty.',
        criteria: [
          'Every demo step works with real data',
          'Nothing on the demo path shows placeholder text',
        ],
        depends_on: [2],
      },
      {
        title: 'Polish what the judges will see first',
        type: 'story',
        priority: 'p2',
        points: 2,
        labels: ['demo'],
        description:
          'The first screen, the names and the empty states: the parts that decide the first impression.',
        criteria: ['The first screen says what the project does without a word from us'],
        depends_on: [3],
      },
      {
        title: 'Write the README and the pitch',
        type: 'task',
        priority: 'p1',
        points: 1,
        labels: [],
        description:
          'What the project does, how it was built and how to run it, plus the slides or notes for the pitch.',
        criteria: [
          'The README says what it is, how to run it and who built it',
          'The pitch fits in the time allowed',
        ],
        depends_on: [0],
      },
      {
        title: 'Rehearse the demo and record a backup video',
        type: 'task',
        priority: 'p1',
        points: 1,
        labels: ['demo'],
        description:
          'Run the demo end to end at least twice, and record it, in case the network or the build fails on stage.',
        criteria: [
          'The demo has been run end to end twice without a hitch',
          'A recording of the demo is saved where the whole team can reach it',
        ],
        depends_on: [3, 5],
      },
    ],
  },
};

export const PROJECT_TEMPLATES: Readonly<Record<ProjectTemplateName, ProjectTemplate>> = {
  web: WEB,
  library: LIBRARY,
  cli: CLI,
  hackathon: HACKATHON,
};
