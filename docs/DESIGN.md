# Design

Clara means clear. The board in the browser is calm and exact: neutral surfaces, compact rows,
hairlines, and colour only where it means something. It should feel like a well-made tool, not
a dashboard. This file is the contract the web app is built against; `web/styles/tokens.css`
is its code, and a test holds the two to the same contrast rules.

## Principles

1. **Colour carries meaning and nothing else.** Surfaces, text, borders and controls are
   neutral. Three kinds of colour exist, and each means one thing:
   - **An agent's hue** says which agent holds a card. Six hues, fixed, never used for
     anything else.
   - **The warm colour** says "this needs you": a blocker with a question, a review, an
     approval, a mention. It appears nowhere else, so a glance finds every place it is.
   - **Red** says something failed or will be destroyed; **green** says a check passed.
2. **Text first.** Every state has words. A colour or an icon is never the only way to tell
   two things apart, so the board reads the same in greyscale, to a screen reader, and to
   someone who cannot tell the hues apart.
3. **Compact and quiet.** A 4-pixel grid, 13-pixel body text, hairline borders, small radii,
   almost no shadow. Density comes from alignment, not from cramming.
4. **One signature motion.** When a card changes column, it travels there. Everything else
   is still or fades.
5. **Nothing waits.** Changes show at once and roll back if the board says no. Moving between
   views shows no spinner. Text being typed is never lost to an update.

What we avoid: purple gradients, glass, glow, emoji as icons, rows of identical rounded cards,
all-caps labels, shadows on everything, a colour per status, a colour per priority.

## Colour

Every value is a custom property on `:root`, prefixed `--clara-`, so an app that embeds Clara
can re-theme it by setting variables (C4.9). The light theme is the hero; the dark theme is
finished to the same standard, not inverted.

### Neutrals

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--clara-canvas` | `#F7F7F8` | `#0E0E10` | The page behind columns and lists |
| `--clara-surface` | `#FFFFFF` | `#161618` | Cards, panels, inputs, menus |
| `--clara-sunken` | `#F1F1F3` | `#1E1E21` | Hover, selected rows, code, column wells |
| `--clara-border` | `#E4E4E7` | `#2A2A2E` | Hairlines between things |
| `--clara-border-strong` | `#D4D4D8` | `#3A3A40` | Dividers that must read at a glance |
| `--clara-control` | `#8A8A93` | `#6E6E77` | Outlines of inputs and checkboxes (3:1 or more) |
| `--clara-text` | `#18181B` | `#EDEDEF` | Titles and body |
| `--clara-text-2` | `#52525B` | `#B4B4BB` | Secondary text: meta, labels |
| `--clara-text-3` | `#6B6B74` | `#8F8F98` | Quiet text: timestamps, hints, placeholders |
| `--clara-ink` | `#18181B` | `#EDEDEF` | The primary button's fill |
| `--clara-on-ink` | `#FFFFFF` | `#161618` | Text on the primary button |
| `--clara-focus` | `#18181B` | `#EDEDEF` | The focus ring |

The primary action is ink on paper, not a brand colour. The focus ring is the strongest
neutral, two pixels with a two-pixel gap, so it shows on every surface and in both themes.

### Meaning

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--clara-warm` | `#C2410C` | `#FB923C` | Needs you: text, icons, the counter |
| `--clara-warm-tint` | `#FFF4E5` | `#2A1A0E` | Needs you: the background of a question |
| `--clara-warm-line` | `#FDBA74` | `#7C3A12` | Needs you: the border of a question |
| `--clara-danger` | `#B91C1C` | `#F87171` | Failed, refused, destructive |
| `--clara-danger-tint` | `#FEF2F2` | `#2A1215` | The background of an error, and of a line a diff removes |
| `--clara-success` | `#166534` | `#4ADE80` | A check passed, criteria met |
| `--clara-success-tint` | `#F0FDF4` | `#0E2316` | The background of a line a diff adds |

### Agent hues

An agent's hue comes from its name: the same agent has the same hue on every board and every
machine. A card an agent holds has a two-pixel bar in that hue on its left edge and the
agent's mark in the hue; nothing else on the card is coloured.

| Token | Light | Dark |
|---|---|---|
| `--clara-agent-1` teal | `#0F766E` | `#2DD4BF` |
| `--clara-agent-2` sky | `#0369A1` | `#38BDF8` |
| `--clara-agent-3` blue | `#1D4ED8` | `#60A5FA` |
| `--clara-agent-4` violet | `#6D28D9` | `#A78BFA` |
| `--clara-agent-5` fuchsia | `#A21CAF` | `#E879F9` |
| `--clara-agent-6` pink | `#BE185D` | `#F472B6` |

The hues skip the warm range (it means "needs you") and the red and green ranges (failure and
success). Each meets 4.5:1 as text on every surface of its theme, so an agent's name can be
written in its own hue. Each has a tint for the agent's mark: the hue at 12% over the surface.

People are neutral: initials on `--clara-sunken`, in `--clara-text-2`.

### Charts

The sprint's burndown and burnup draw the work in one blue and read it against a quiet dashed
line in `--clara-text-3`: the ideal on the burndown, the scope on the burnup. A chart never
uses the warm, red or green colours, which keep their meanings, nor an agent's hue. The values
are written in text colours beside a short key of the line, never in the line's colour.

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--clara-chart` | `#2563EB` | `#3B82F6` | The line of a chart: work left or done |
| `--clara-flow-todo` | `#6DA7EC` | `#184F95` | Cumulative flow: to do |
| `--clara-flow-progress` | `#2A78D6` | `#256ABF` | Cumulative flow: in progress or blocked |
| `--clara-flow-review` | `#1C5CAB` | `#3987E5` | Cumulative flow: in review |
| `--clara-flow-done` | `#0D366B` | `#86B6EF` | Cumulative flow: done |
| `--clara-series-1` | `#257DE0` | `#338CED` | A chart's first series, blue |
| `--clara-series-2` | `#F47230` | `#E76624` | A chart's second series, orange |
| `--clara-series-3` | `#00B894` | `#00A888` | A chart's third series, green |
| `--clara-series-4` | `#F2A600` | `#D28E05` | A chart's fourth series, amber |
| `--clara-series-5` | `#EE7FAC` | `#E24D8B` | A chart's fifth series, pink; the fifth is Other |

The cumulative flow stacks four states of the work, so it needs four colours that read in
order. They are steps of the same blue, the work done the strongest, darkest on the light
canvas and lightest on the dark one, each step at least 1.4:1 from the next and checked for
colour blindness with the dataviz palette validator. The lightest step of each theme is under
3:1 against the canvas, so the chart always has a legend that names each band and a table of
the same numbers; colour is never the only way to tell them apart.

### Contrast

Body text is at least 7:1 on its surface; secondary text at least 4.5:1 on every surface it
sits on, including `--clara-sunken`; control outlines and icons that carry meaning at least 3:1.
`test/unit/web/tokens.test.ts` reads `tokens.css` and fails when a pair drops below its rule.

## Type

System fonts, so nothing is downloaded and every platform looks native:

- Sans: `-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif`
- Mono: `ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace`

| Token | Size / line | Weight | Used for |
|---|---|---|---|
| `--clara-text-xs` | 11 / 16 | 500 | Counters, keyboard hints |
| `--clara-text-sm` | 12 / 16 | 400 | Meta lines, labels, timestamps |
| `--clara-text-md` | 13 / 20 | 400 | Body, card titles, rows (the default) |
| `--clara-text-lg` | 15 / 20 | 500 | Section titles |
| `--clara-text-xl` | 20 / 28 | 600 | A ticket's title, a view's title |
| `--clara-text-2xl` | 24 / 32 | 600 | Empty-state headlines |
| `--clara-text-touch` | 16 / 24 | 400 | Fields on a phone, which zooms in on smaller text |

Weights are 400, 500 and 600, never bold-on-bold. Ticket ids, counts, points and dates use
tabular figures (`font-variant-numeric: tabular-nums`) so columns of numbers line up. Ids are
in the sans face, not mono: `CLA-12` is a name, not code. Labels are sentence case; nothing is
set in capitals.

## Space, size and shape

- **Grid.** Every size is a multiple of 4 pixels. Spacing tokens: `--clara-space-1` 4,
  `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-12` 48, `-16` 64.
- **Controls.** 28 pixels tall (24 when small, 32 for the main input of a view). Touch targets
  on a phone are at least 40 by 40, with the extra as padding, not as visual size; a field,
  which cannot carry an invisible hit area, is 40 tall there instead.
- **Sizes of parts.** Chips 20 tall (`--clara-chip`); marks 16, 20 and 28
  (`--clara-mark-sm/md/lg`); the agent bar, the drop line and the focus ring 2 (`--clara-bar`,
  `--clara-ring`); the live dot 8 (`--clara-dot`); the filter at most 480 wide; dialogs 400,
  560 and 720; toasts 380; a board column 288, or 85% of the screen on a phone
  (`--clara-column-narrow`). Lines (borders, the bar, the ring) and the 6-pixel radius are the
  only sizes off the 4-pixel grid.
- **Radii.** `--clara-radius-sm` 4 (controls, chips), `--clara-radius-md` 6 (cards, panels),
  `--clara-radius-lg` 8 (dialogs, the palette), `--clara-radius-full` (avatars).
- **Borders.** One pixel, `--clara-border`. Cards sit on a sunken column well with a border,
  not a shadow.
- **Elevation.** Only things that float above the page cast a shadow: menus, the palette,
  dialogs, toasts and the card being dragged. One token, `--clara-shadow-float`:
  `0 1px 2px rgb(0 0 0 / 6%), 0 8px 24px rgb(0 0 0 / 10%)` in light, stronger in dark.

## Layout

- **Shell.** A sidebar on the left with the project and the views (home, board, backlog,
  sprint, agents, review, insights, project, activity, settings), and a header over the content
  with the view's title, its filter, the needs-you counter and a hint for the palette. A page
  without an entry of its own (the graph, the brief's editor, the notes, the plan) marks the
  entry it belongs under (D-164).
- **Tabs in a view.** Two ways of looking at one place sit as tabs at the start of the view's
  bar: Columns and Graph on the Board, Brief and Notes on Project, Chats and Headless runs on
  Agents. Each tab is a link with an address of its own, marked with `aria-current`.
- **Breakpoints.** At 1200 pixels and wider the sidebar is 224 wide with labels. From 768 to
  1199 it is a 56-pixel rail of icons with tooltips. Below 768 there is no sidebar: the header
  holds a menu button that opens the views as a sheet, and board columns scroll sideways one
  column per screen, snapping.
- **The ticket** opens as a panel on the right, 560 wide, over the view it was opened from,
  so the board stays in sight. Below 1024 pixels it takes the whole screen. Its address is its
  own (`/ticket/CLA-12`), so it can be linked, reloaded and opened in a new tab.
- **Width.** Text blocks (descriptions, the brief) are at most 72 characters wide.
- **A list and what is chosen in it.** The runs, review and docs views are a list on the
  left, 360 wide, and the chosen run, ticket or doc beside it, from 1024 pixels wide. Narrower,
  the chosen one takes the whole view, with a way back to the list. What is chosen is in the
  address (`#/runs?run=<id>`, `#/review?ticket=CLA-12`, `#/docs?doc=playbook/run-migrations`),
  so it can be linked and reloaded.

### Graph

The order a sprint's or an epic's tickets can be done in (SPEC D7), drawn by a layered layout
written by hand (`web/views/graph/layout.ts`). Each ticket sits one column right of the
furthest thing it waits for, so a column holds work that could go at the same time, and an
edge that skips columns runs through a slot of its own and never under a ticket. Columns are
ordered to cross fewer lines, with the board's rank breaking ties, so the drawing holds still
while nothing changes. The work drawn is in the address (`#/graph?sprint=S3`,
`#/graph?epic=CLA-4`), chosen with the button beside its name; without one it is the sprint the
board is on, else the first epic with work.

- **A ticket** is a box 216 by 104: its id and its state in a word with the status icon
  ("Waiting for CLA-8", "Ready", "In the backlog"), its title on up to two lines, and a foot.
  The foot is the run going on it, else "Outside this sprint" for a ticket the work waits for
  that is not in it (drawn dashed, at the top of the first column), else its holder and points.
- **The flight deck.** While `clara work` runs, a ticket an agent works on wears the agent's
  hue down its left edge, as a card does, with a pulsing dot and "claude, 4 min, $0.32".
  Above the graph, one line adds up the work ("5 of 12 tickets done, 13 of 30 points"), says
  when it is likely done ("80% likely done by Thu 26 Nov, 40% by the sprint's end", from
  `insights.forecast` over the last 28 days, the same seeded forecast the insights view shows)
  and the agents going ("2 agents working, $0.64 so far"). One date, the one four in five
  futures beat, because a line above a drawing is glanced at; the insights view has all three.
- **Lines** are neutral. A line from work not yet done is `--clara-text-3`; one from done work
  is the quieter `--clara-border-strong`, since it no longer holds anything back. Pointing at
  or focusing a ticket draws its lines and neighbours in `--clara-text`. A blocked ticket has
  the warm border a blocked card has, because a person is needed; a done one has the filled tick.
- **Reading it without the lines.** Each ticket says in words what it waits for and what waits
  for it ("Waits for CLA-2 and CLA-8. CLA-5 waits for it."), and the arrow keys follow the
  lines. A loop a hand edit left is named above the graph and left out of the drawing.
- **Size.** The graph scrolls inside its own frame, sideways on a phone; the page never does.

### Home

A board's home (D-164) is the project at a glance, each part a link to the page that holds the
whole of it. A plan waiting for a yes comes first, with its summary and a button to review it.
Then the project's name and key, the first line of its brief (or a link to write one), and
the bar of how far its work has moved, as the projects page draws it: a segment per status in
the order work flows, with each count beside a dot of its colour.

Below, two columns, one above the other on a phone. On the left, the work: what waits for you
(chats waiting in their terminal, questions, reviews, requests and mentions, counted, in the
warm colour) beside the chats working now; the open sprint with its days and what is done, or,
with none open, the five tickets up next and a link to plan a sprint; and each epic with how
much of it is done, as words and a thin meter in the done colour, the epics with work open
first. On the right, how it is going: this week's finished work against the week before, what
is in progress and the middle time from start to done; the brain's notes, the most linked of
them and how many things its check found to tidy; and the last few things that happened.
Parts are set apart by space and a hairline, not boxes. A part with nothing in it says so in
one quiet line. With several boards open, Home is the list of projects instead.

### Second brain

Every note of the project, drawn as one graph around the project (D-165, D-170), with the file
tree on one side and the note open on the other. A note's size grows with its lines, so hubs
stand out; its colour is its group, named in the legend, which also hides a group. Notes the
board makes without a file (a label, a person, an agent) are hollow rings in their group's
colour, and a link to a page not written yet is an outline. Names come in as the graph is
zoomed, the most linked first; pointing at a note lights it, its lines and its neighbours and
dims the rest. The gear opens the settings, as Obsidian's: filters (done tickets, notes with no
links, notes not written yet), display (arrows, the zoom names come in at, note size, line
thickness, and playing the opening again) and the four forces, each a native switch or slider
with its name, and Restore defaults. Each viewer keeps their own settings in the browser. Under
an open note is its local graph, the notes within one to three links of it.

### Agents

The Claude Code chats on this machine (D-158), the open ones first, waiting before working,
newest first, then up to twenty that ended. A row is a dot for its state (warm when Claude
waits for the person, green while it works, grey once ended), the ticket's id and title as a
link, or "The planning chat", what it is doing in words, and its model, effort, start and
calls to Clara as quiet facts. With no chat yet, the view says the one sentence to say to
Claude Code, with a button that copies it. Headless runs are the second tab.

### Headless runs

Every agent run on the machine serving the page, newest first (SPEC D7). Above the list, one
line: what agents spent in the last 24 hours, what runs going hold back, and what is left of
the day's limit. A permission an agent waits on is listed first, in the warm colour, with
Allow and Deny. A row is the ticket, the run's state in a word with its icon, the agent's
mark, how long it took and what it spent. A run going says "Running" or "Checking"; a
finished one says how it ended in the CLI's words ("Handed in", "Stopped at a limit"). Only
a blocked run is warm, because its question waits on a person; failed and crashed runs are
in the danger colour; the rest are neutral, with the tick in green for work handed in.

The chosen run shows its facts (agent, model, permissions, branch, who started it, its limits
against what it used), why it ended, each attempt and its checks, and its log: one line per
thing the agent did, as plain text, newest at the bottom, following the run while it goes.
A going run has Stop this run, which asks its conductor to stop it as `clara stop` does (D-174); where the page cannot change the board, the view gives the command instead.

### Review

The queue is the tickets in review, oldest handed in first. The room for one ticket reads top
to bottom as a reviewer works: who handed it in and when, on which branch and commit, and
the pull request; the agent's summary; the acceptance criteria, each met or not; the checks
on the commit handed in, with the end of a failed check's output; the changes, as a list of
files with the lines each adds and removes, then the diff file by file; and what reviewers
said before. The three actions stay at the foot of the room: Approve (primary), Request
changes (a text box) and Reject (a confirming dialog). Approve says what landing will do, as
the board's `conductor.on_approve` sets it.

A diff marks an added line with `--clara-success-tint` and a removed one with
`--clara-danger-tint`, as the tokens above say, and a sign column says added or removed, so
the colour is never the only sign; every line is text, never markup. A file of more than 300 changed lines starts folded.

### Settings

One column of sections, each a heading, a line saying what it is for, and its controls; a
change is saved as it is made and its notice says what changed, with Undo. The project, its
people, review, checks, then *Agent runs* (the base branch, what approving does as three
described choices, the limits on a run, the setup commands as an ordered list edited in
place), then *Routing* (the rules as a numbered list in the order they are tried, each with
its query or "Every ticket", the agent's mark and name, and move up and remove; a form below
adds one), then limits and automations, the agent profiles, and the copy-paste setup for
each agent. Where a
command runs only after `clara trust`, a note with a lock says so: the page shows commands
and never grants trust (D8). On a phone a rule's query and agent stack beside its number.

### Project

The brief, read first, as text through the same sanitising renderer as every other text on
the board, with Edit the brief and See the plan above it; the editor is a page of its own.
The notes are the second tab. A board with no brief yet says what one is for and who writes
it. The plan an agent proposes has its own page, the width of two columns, with the same
review and Apply as before.

### Docs

What the project has written down (SPEC D7, D10): the playbooks and decisions agents learn
from, and the pages people keep in `.clara/docs`. The list is in four groups, each with its
count: *Drafts*, the notes an agent or a person proposed, the longest waiting first, since each
waits on a person; then the accepted *Playbooks* and *Decisions* by title; then the *Pages*,
the conventions first. A group with nothing in it says in a line what would go there. A draft
is not warm and is not in what needs you: nothing stops while it waits, and an agent is given
only what a person accepted.

The chosen doc reads as a column of text: its kind ("Draft playbook", "Decision", "Page"), its
title, and one sentence on who stands behind it ("Proposed by claude 2 hours ago.", "Accepted
by ada yesterday, proposed by claude."). A draft has Accept (primary) and Reject (danger, with
a dialog that asks why, optionally); each comes with Undo, and rejecting goes back to the list.
An agent viewing the page is told that a person decides. Then the text, through the sanitised
Markdown renderer, without a first `# ` heading that repeats the title; *Who it reaches*, the
work a note goes to in words, as `library/context/notes.ts` matches it ("PAY-8, or work under
or waiting for it", "work labelled refunds", "work that changed `src/money.ts`"); and the file
it is kept in, which is where an accepted note or a page is changed. The conventions page says
every agent's context pack carries it. A link to a doc that is gone says so beside the list.

### Replay

The board at a past moment (SPEC D7, D11), from Replay above the activity feed. A panel holds
the scrubber: a heading with the moment ("The board at 12 Nov 2026, 15:04"), Back to now, then
Earlier change, the slider, Later change and Play in one row, the first and last moments under
it, and where the slider stands in words ("Change 14 of 31."). Each stop is a moment something
changed, so the slider moves from one change to the next, not through empty hours. Under it,
what was done at that moment, as the feed words it, five at most and a count of the rest.

Below the panel, the board as it was: every column always there, "None" in an empty one, so a
ticket is seen to move from one to another as the moment does. A ticket is its id, its title
and who held it; the ones the moment's changes touched say "Changed" and have the stronger
border. The id opens the ticket as it is now. Before the first change the board is empty and
says so. The feed's filters still apply, so the stops can be one person's or one ticket's.

### Insights

How the work flows, when what is left is likely done, and how each agent did (SPEC D11), all
arithmetic over the log. A switch at the top chooses the window, 14, 28 or 90 days, kept in
the address (`#/insights?days=90`); it sets the flow's days, the history the forecast takes its
pace from, and the time the agents' table counts. Then, top to bottom:

- **Figures.** Done in the window and a week's average, the median cycle, lead, review and
  blocked times with how long 85% of tickets took, and the work in progress now.
- **Flow.** Two charts side by side, one under the other on a phone. *Done each week* draws a
  bar a week in `--clara-chart`, in points once any finished ticket had them, with a switch to
  tickets; a week the window cuts, at either end, is lighter and says which of its days count
  ("so far", "from 23 Oct"). *Tickets by state* stacks the
  four flow colours a day, the work done at the bottom, a column a week once the window is
  longer than five weeks; the backlog is left out. Each has a readout above it that names
  what the pointer or the arrow keys picked, and its numbers in a table under "Show the
  numbers".
- **Velocity.** The sprints closed most recently, points and tickets committed and done.
- **Forecast.** The work it counts (the active sprint, else the open work outside the
  backlog), then the dates by which 50, 80 and 95% of 10,000 seeded futures finished, the
  chance of finishing by the sprint's end, and where the numbers come from. With no pace to
  go on it says so, and what would give it one.
- **Agents.** Each agent and model: finished of handed in, first-pass approval, the average
  time from claim to approval, runs and their spend, spend a ticket and a point. Spend is a
  dash for work done in an agent's own session, which Clara did not start and cannot price.

## Components

Each component has a default, hover, active, focus, disabled and, where it applies, selected
and error state. Hover is `--clara-sunken`; selected is `--clara-sunken` with
`--clara-border-strong`; focus is the ring; disabled is `--clara-text-3` text with no hover.

- **Button.** Primary (ink), secondary (surface with a border), quiet (no border, for toolbars)
  and danger (secondary with danger text; filled only inside a confirming dialog). Label in
  sentence case, a verb first: "Add ticket", "Start sprint".
- **Input, text area, select.** Surface fill, control outline, 28 pixels. The select is the
  native one, styled, so it works with every keyboard and screen reader.
- **Menu and popover.** Surface, border, float shadow, 4-pixel inset items 28 tall. Type to
  filter, arrows to move, Enter to choose, Escape to close.
- **Card.** A ticket on the board. Line 1: id, then the title (up to three lines). Line 2:
  criteria met (2 of 3), priority, points, labels, the holder's mark. A card held
  by an agent has the agent's bar and, while it works, a live line of what it is doing. A
  blocked card shows its question in the warm tint with an answer field one click away.
- **Row.** A ticket in a list: the same facts as a card on one line, 36 pixels tall.
- **Chip.** A label: neutral outline, 20 tall, no fill. Never coloured.
- **Mark.** Who holds a ticket. A person: initials in a neutral circle. An agent: the first
  letter in the agent's hue on its tint, in a rounded square, so people and agents differ by
  shape as well as colour.
- **Status icon.** Drawn, not coloured: an empty dashed circle for backlog, an empty circle for
  todo, a half circle for in progress, a three-quarter circle for in review, a filled circle
  with a tick for done, a circle with a bar for blocked (in the warm colour, because a blocker
  needs someone).
- **Priority icon.** Signal bars, neutral: four bars for p0, three, two, one for p3.
- **Counter.** The needs-you count in the header: warm text on the warm tint, hidden at zero.
- **Toast.** Bottom right (bottom centre on a phone), one line saying what happened and an
  action ("Undo", "Retry"). Errors stay until dismissed; everything else leaves after five
  seconds and pauses while hovered or focused.
- **Dialog.** For the few things that cannot be undone, or that need a choice before they
  happen (closing a sprint asks where its unfinished work goes). The title says what will
  happen; the confirm button repeats the verb ("Reject ticket", "Close sprint").
- **Empty state.** One sentence on what this view is for and one action to take next, never
  an illustration.
- **Kbd.** A key in a hint: 11-pixel text on `--clara-sunken`, radius 4.

## Icons

A small set drawn for Clara in inline SVG: a 16-pixel grid, 1.5-pixel strokes, round caps and
joins, `currentColor`, no fills except for status icons. Each icon is a function in
`web/icons.tsx`; no icon font and no library. Icons beside text are hidden from screen
readers; an icon alone has a label.

## Motion

| Token | Duration | Easing | For |
|---|---|---|---|
| `--clara-motion-fast` | 100 ms | `ease-out` | Hover, press, focus |
| `--clara-motion-base` | 180 ms | `cubic-bezier(0.2, 0, 0, 1)` | Panels, menus, toasts |
| `--clara-motion-travel` | 360 ms | `cubic-bezier(0.2, 0.8, 0.2, 1)` | A card changing column |

**Card travel** is the one signature motion. When a ticket changes status, by your hand or
anyone else's, its card is measured where it was and where it lands, and moves between the
two (FLIP), with a brief highlight in the mover's colour if an agent moved it. Cards that make
room slide by the same rule. When several move at once, they start 30 ms apart.

With `prefers-reduced-motion: reduce`, nothing travels or slides: a moved card appears in its
new place with a short fade of its outline, and panels open without sliding.

## Words

- Sentence case everywhere, including buttons and titles.
- Say what happened, then what to do: "Someone else claimed CLA-12 a moment ago. Pick another
  ticket from Ready." Errors from the board carry Clara's hint; the web shows it as is.
- Name things the way the CLI does: ticket, sprint, claim, review, approve, request changes.
- Times are relative when recent ("4 min ago") and absolute on hover and in the timeline.
- Agents are named as they are on the board: `agent:claude` reads "claude" with its mark.

## Accessibility

- Contrast as above; focus always visible; nothing depends on hover alone.
- Every action works from the keyboard, including moving cards (below), and every control
  has an accessible name.
- A polite live region announces moves made by others ("claude moved CLA-12 to In review"),
  throttled to one announcement every two seconds, summarising a burst ("4 tickets moved").
- `prefers-reduced-motion` and `prefers-color-scheme` are respected; the theme can also be
  set by hand and is remembered on this browser.
- Axe reports no serious or critical violations on any view, in either theme.

## Keyboard

`?` lists every shortcut. Single keys work when no text field has focus.

| Keys | Action |
|---|---|
| `Ctrl K` or `⌘ K` | The command palette: every view, every action, every ticket |
| `c` | Add a ticket |
| `/` | Filter the view with the query language |
| `j` `k`, arrows | Move between cards or rows |
| `Enter` | Open the focused ticket |
| `Escape` | Close the panel, menu or dialog |
| `s` | Change the focused ticket's status |
| `a` | Assign the focused ticket |
| `p` | Change its priority |
| `n` | What needs you |
| `g` then `h`, `b`, `l`, `s`, `g`, `r`, `u`, `a`, `p`, `o`, `i`, `d`, `n`, `,` | Go home, or to the board, backlog, sprint, graph, review, agents, activity, project, plan, brief editor, notes, insights, settings |
| Arrows, `Home`, `End`, on the graph | Follow the lines: left to what a ticket waits for, right to what waits for it, up and down its column |
| Arrows, `Home`, `End`, on the replay's slider | One change earlier or later, the first change, the newest |
| `Ctrl S` or `⌘ S` | Save the brief, while editing it |

**Moving a card by keyboard:** focus the card, `Space` to pick it up, left and right to change
column, up and down to change place, `Space` to drop, `Escape` to put it back. Each step is
announced ("CLA-12, In progress, position 2 of 5").

## Screenshots

Every view, a ticket open and the palette are captured at 1440, 1024 and 390 pixels wide, in
light and dark, by `npm run screenshots`, as pictures named `<view>-<width>-<theme>.png`. The
Brain page and an open brain note are also kept at 1440 in both themes: 124 pictures in all. They
are taken against the same sample board as the browser journeys, made with the CLI as people
and agents would make it: an agent working, one blocked on a question, work in review, a
sprint and a backlog. The captures were reviewed in two rounds; what each round changed is in
`docs/EVIDENCE/M4.md`, and the final set is in `docs/screenshots/`.
