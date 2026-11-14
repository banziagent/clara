# Status

What exists, what is tested, and what is not built. This file is the source of truth for
every claim in the README: a feature is "done" only when it has a test that runs in CI.

Last updated during milestone **M5** (2026-11-18). M4 ended with its fresh-eyes review.

## Built

| Area | State | Proof |
|---|---|---|
| Toolchain, build, gates, CI workflows | done | `npm run ci`; `docs/EVIDENCE/M0.md` |
| `clara --version`, `--help`, unknown command exits 2 | done | `test/unit/cli/run.test.ts`, `scripts/pack-smoke.mjs`, `scripts/budgets.mjs` |
| Errors with a stable code, a message and a hint | done | `test/unit/core/errors.test.ts` |
| Deterministic clock, ids and randomness; event ids that never go backwards | done | `test/unit/core/env.test.ts` |
| Model: tickets, sprints, releases, agents, views, config, events; id, key and actor rules | done | `test/unit/model/` |
| File format: deterministic, round-trip safe, unknown keys kept, Windows line endings read | done | `test/unit/format/`, `test/property/format.property.test.ts` |
| Format version and migrations (`project.migrate`) | done | `test/unit/format/migrate.test.ts`, `test/unit/ops/load-migration.test.ts` |
| JSON Schemas of the format, published as `clara/schemas/<name>.schema.json` | done | `test/unit/model/json-schemas.test.ts`, `scripts/pack-smoke-extra.mjs` |
| Storage interface and the memory adapter | done | `test/conformance/storage.ts`, `test/unit/storage/memory.test.ts` |
| Disk storage: lock, journal, crash recovery, watching, safe paths | done | `test/unit/storage/fs.test.ts`, `test/integration/storage-disk.test.ts` |
| Many processes on one folder: one claim wins, no lost appends, no half commits | done | `test/integration/storage-disk.test.ts`; `docs/EVIDENCE/M1.md` |
| Activity log: one event per change, undo-aware reading, replay to ticket state | done | `test/unit/log/`, `test/property/ops.property.test.ts` |
| Board rules (D2): claims, dependencies, moves, review, ranks, epics, sprints, mentions, readiness | done | `test/unit/rules/` |
| Query language (D3), documented in `docs/QUERY.md` | done | `test/unit/query/`, `test/property/query.property.test.ts` |
| Operations engine: retries on conflict, undo of your last change or of one named by its first event, derived events | done | `test/unit/ops/engine.test.ts` |
| Operations registry: 45 operations, each named, described and schema-checked | done | `test/unit/ops/registry.test.ts` and one test file per area in `test/unit/ops/` |
| Doctor: `doctor.check` finds and `doctor.fix` repairs what a merge or a hand edit broke | done | `test/unit/doctor/`, `test/unit/ops/doctor.test.ts` |
| Library public API: `clara` (runs anywhere) and `clara/node` (adds disk storage) | done | `test/unit/core/public-api.test.ts`, `test/unit/core/boundaries.test.ts`, `scripts/pack-smoke-extra.mjs` |
| Budget: board data for 10,000 tickets, warm, under 500 ms (74 ms) | done | `scripts/budgets-library.mjs`; `docs/BENCHMARKS.md` |
| CLI: 80 commands for setting up, tickets, flow, review, sprints, releases, saved views, agents (`agents`, `context`, `mcp`, `setup`, `start`, `work`, `runs`, `logs`, `stop`, `allow`, `deny`, `resume`), planning (`idea`, `plan`), insights (`stats`, `forecast`, `scorecard`), notes (`docs`), the board in a browser (`serve`) and the demo (`demo`); D4 without `top`, `ask` and `do` | done | `test/integration/cli-lifecycle.test.ts`, `test/unit/cli/` |
| CLI conventions: `--json` everywhere, `--as`, `--quiet`, colour rules, exit codes 0 to 3, ids as `12`, `gen-12` or `GEN-12`, near-miss suggestions | done | `test/unit/cli/run.test.ts`, `test/unit/cli/args.test.ts`, `test/unit/cli/colour.test.ts` |
| Output for people and for scripts, pinned by golden files | done | `test/integration/cli-golden.test.ts`, `test/fixtures/cli/` |
| `clara` on its own: what needs you, what is in progress, what is ready | done | `test/fixtures/cli/home.txt` |
| Help, and `docs/CLI.md` generated from the command table; every `clara …` hint names a real command and flag | done | `test/unit/cli/help.test.ts`, `test/unit/cli/reference.test.ts`, `test/unit/cli/hints.test.ts`; the docs gate |
| Shell completion for bash, zsh and fish | done | `test/unit/cli/completion.test.ts` |
| Who is acting: `--as`, `CLARA_ACTOR`, git's name, the login name | done | `test/unit/cli/actor.test.ts` |
| `clara verify` runs the board's checks on the checkout's commit and records them; `clara complete` hands in that commit | done | `test/unit/conductor/gates.test.ts`, `test/unit/git/repo.test.ts`, `test/integration/cli-lifecycle.test.ts` |
| Trust: nothing from the board's config runs until a person says yes in the terminal | done | `test/unit/conductor/trust.test.ts`, `test/integration/cli-lifecycle.test.ts` |
| Inside a git worktree, the main checkout's board | done | `test/unit/cli/where.test.ts`, `test/integration/cli-lifecycle.test.ts` (real worktrees) |
| The parsed board is kept between commands under `CLARA_HOME` | done | `test/unit/cli/cache.test.ts`, `test/integration/cli-cache.test.ts` |
| Budget: `clara list` on 1,000 tickets under 200 ms (141 ms); 400 ms on Windows, where hosted CI measured 304 ms (D-071) | done | `scripts/budgets-library.mjs`; `docs/BENCHMARKS.md` |
| Clara's own remaining work lives on its own board, worked as `agent:claude` and reviewed by its checks | done | `.clara/`; the doctor gate; `docs/DECISIONS.md` D-043 |
| A ticket file that cannot be read is named, not hidden: lists warn, `show` says why, `open` opens it to fix | done | `test/integration/cli-lifecycle.test.ts`; D-069 |
| Security model (D15) for what exists: paths, trusted commands (only a person grants trust), terminal output, secrets in check output, supply chain, privacy; `SECURITY.md` | done | `test/security/`; `docs/SECURITY-MODEL.md` |
| Release workflow: a person starts it, it runs every gate, then publishes with provenance through trusted publishing | built, never run | `test/security/supply-chain.test.ts`; `docs/LAUNCH-CHECKLIST.md` |
| MCP server (D5): `clara mcp` on standard input and output, 18 tools, 3 resources, 4 prompts; agents only, refusals as tool errors with the next step, no tool deletes | done | `test/integration/mcp-conformance.test.ts`, `test/integration/mcp.test.ts`, `test/unit/mcp/`; `docs/MCP.md` |
| MCP over HTTP: the same server passes the same conformance suite through Streamable HTTP | built, not served | `test/integration/mcp-conformance.test.ts`; the hosted app (M8) will serve it. The local server does not: locally, agents use `clara mcp` (D-088) |
| The working agreement (D6), one text in the MCP instructions, the skill, the plugin and the `AGENTS.md` block; board text fenced as information, not instructions | done | `test/unit/context/`, `test/unit/mcp/channels.test.ts` |
| Context packs: what a ticket needs, within a budget (`clara_context`, `clara context`) | done | `test/unit/ops/context.test.ts`, `test/unit/context/render.test.ts` |
| `clara resume`: the ticket you were working on and its last handoff | done | `test/unit/cli/resume.test.ts`, `test/integration/plugin-hook.test.ts` |
| Claude Code plugin: the `clara` skill, `/clara:plan`, `/clara:next`, `/clara:standup`, `/clara:review`, the MCP server and a session-start note, generated from the server | done; validated, installed and connected in Claude Code 2.1.327 | `test/unit/mcp/channels.test.ts`, `test/integration/plugin-hook.test.ts`; `docs/EVIDENCE/M3.md` |
| `clara setup claude`: `.mcp.json`, `.claude/skills/clara`, the block in `CLAUDE.md` | done; the server it writes was started by Claude Code 2.1.327 | `test/integration/cli-setup.test.ts`; `docs/EVIDENCE/M3.md` |
| `clara setup` for Codex, Cursor, Gemini CLI, Antigravity, OpenCode and Copilot CLI, in the repository or with `--global` | experimental, not tested against the real CLI | `test/integration/cli-setup.test.ts` against fixtures of each documented format; `docs/VERIFIED.md` Part 2 |
| Guards for agents: over MCP, the name set outside the model wins and a connection keeps its name (D-083); an agent rewrites only the description of a ticket it holds and not in review (D-084); context packs send agents to `clara verify` and fence the config's checks (D-085) | done | `test/integration/mcp.test.ts`, `test/unit/ops/tickets.test.ts`, `test/unit/context/render.test.ts` |
| The plugin and `--global` settings start `npx -y --prefix <their own folder> clara`, so the open repository cannot choose what runs as Clara (D-086) | done; the plugin connected this way in Claude Code 2.1.327 | `test/security/launcher.test.ts` (the real npx, offline); `docs/EVIDENCE/M3.md` |
| `board.get`: the whole board as cards, with the sprints, views, agents, settings and unreadable files; `idea.update` writes an idea, refusing an edit made over a newer one | done | `test/unit/ops/board.test.ts`, `test/unit/ops/context.test.ts` |
| Local server (D15, D-088): `clara serve` on 127.0.0.1, every REST operation at `POST /api/ops/<name>`, live updates as patches over Server-Sent Events; local names only, writes from its own page only, JSON only, 1 MiB bodies, a key per start sent in a header, never a cookie, and `--open` through a file only you can read; a strict content security policy; mountable under a path (`clara/server`) | done | `test/security/server.test.ts`, `test/integration/server.test.ts`, `test/integration/cli-serve.test.ts`, `test/unit/server/`, `test/unit/model/patch.test.ts`; `docs/SECURITY-MODEL.md` |
| The web board (D7): the board, the backlog, a ticket, the sprint with its burndown and burnup, the activity, the idea, insights, settings, what needs you and the command palette, in Preact with no component library; changes shown at once and taken back when the board says no, an Undo on each change's notice that takes back that change, live updates from the CLI, agents and a pull, a draft kept through an update or a send, the backlog drawn as it scrolls (ten thousand rows included) | done, in Chromium | `test/unit/web/` (the store, the plans behind each view, the keyboard map, the filter); the browser journeys in `test/e2e/`; `docs/EVIDENCE/M4.md` |
| Keyboard first, a phone, accessibility: a morning's work done by keyboard alone, the focus always visible, 40 by 40 reach for every control on a phone, no serious axe violation on any view or dialog in either theme, and with reduced motion nothing moves (a moved card's outline still fades) | done, in Chromium | `test/e2e/keyboard.spec.ts`, `test/e2e/phone.spec.ts`, `test/e2e/axe.spec.ts`, `test/unit/web/styles.test.ts` |
| Ticket text in the browser (D15): raw HTML shown as text, links to the web or mail only, images as links, DOMPurify after the renderer, and a content security policy that runs only the page's own scripts | done | `test/unit/web/markdown.test.ts`, `test/e2e/markdown.spec.ts`; `docs/SECURITY-MODEL.md` |
| Design: `docs/DESIGN.md`, every colour and size a token (`styles.test.ts`), light and dark, and 54 screenshots from two review rounds in `docs/screenshots/` | done | `test/unit/web/styles.test.ts`, `test/unit/web/tokens.test.ts`, `test/e2e/visual.spec.ts`; `docs/EVIDENCE/M4.md` |
| Budgets: the page's first load under 100 KB gzipped (80.5 KB), each lazy chunk under 60 KB (Markdown, 26.8 KB), and no zod in the page | done | the web gate (`scripts/build-web.mjs`) |
| Running agents (D8, D-103, D-104): `clara start`, `clara work` with waves, per-agent limits and the daily ceiling, `clara runs`, `clara logs [-f]`, `clara stop`; a worktree per run, the board's checks as its gate, a blocked run resumed with its answer | done against the fake agent of E1 | `test/integration/dispatch.test.ts`, `test/integration/work.test.ts`, `test/integration/cli-start.test.ts`, `test/integration/cli-work.test.ts`, `test/integration/cli-runs.test.ts` |
| The Claude Code adapter and its permission profiles (`guarded`, the default, and `auto`; `open` is refused) | experimental, not tested against the real CLI, and labelled so in `clara agents`, `clara start` and `clara work`; the one capped real run is `scripts/claude-smoke.mjs`, a person's step (D-113, `docs/LAUNCH-CHECKLIST.md` step 5) | `test/unit/conductor/claude.test.ts`, and the fake agent behind it in every test above; the smoke script against the fake agent in `test/integration/claude-smoke.test.ts` |
| The adapters for Codex, Gemini CLI, Antigravity CLI, Cursor CLI, OpenCode and Copilot CLI (D8, D-112): each run held by the agent's own controls for that run (sandbox, mode, policy or rules), pushing refused by a rule where the agent takes one, `auto` held as `guarded` where it has no reviewer, `open` only with consent; the files each loads by itself trusted like the checks before every attempt; only the time limit binds | experimental, not tested against the real CLI, and labelled so in `clara agents`, `clara start` and `clara work` | `test/unit/conductor/codex.test.ts`, `gemini.test.ts`, `antigravity.test.ts`, `cursor.test.ts`, `opencode.test.ts`, `copilot.test.ts`; `test/integration/dispatch.test.ts`, `test/security/commands.test.ts`; `docs/VERIFIED.md` Part 2 |
| `clara agents` (D8, D-109): the agent programs here, with version and sign-in, and every agent the board names (profiles, routing, assignees, the reviewer) with what would stop it from starting; runs only each program's version and sign-in check, never a board's command, and never shows the account; `clara start` and `clara work` run the same check and refuse before a run | done against the fake agent of E1; the probe run against the real Claude Code 2.1.327 | `test/unit/conductor/agents.test.ts`, `test/integration/cli-agents.test.ts` |
| Custom agents (D8, D-108): any agent with a command line, from a template in its profile (`command: aider --message {prompt}`), trusted like the checks, started without a shell, read by its commits and exit code; never a reviewer. Its permissions are its own: Clara cannot enforce them | done against a scripted command | `test/unit/conductor/custom.test.ts`, `test/integration/custom-agent.test.ts`, `test/security/commands.test.ts` |
| Review (D9, D-105): `clara review` shows what a ticket handed in; `clara approve` lands it as a pull request (pushed, opened with `gh`, its body defused) or a local merge, refusing first what would stop it; `clara reject` discards the run's branch after a yes | done against a bare remote and a fake `gh`; not yet run against GitHub | `test/integration/cli-review.test.ts`, `test/integration/land.test.ts`, `test/unit/conductor/land.test.ts`, `test/integration/branch.test.ts` |
| Runs and changes as operations (D-115): `run.list` (CLI, REST, SDK) and `run.get` (REST, SDK), paged so a run still going can be followed; `ticket.changes` (REST, SDK), a branch's files and diff from the checkout, read with no diff program from git's config; approving through `clara serve` lands the work as `clara approve` does | done | `test/unit/ops/run-reads.test.ts`, `test/integration/git-reader.test.ts`, `test/integration/server-approve.test.ts` |
| The approval bridge (D8, D-107): in a guarded run, a tool its rules do not allow is put to a person through `clara_permission`, shown by `clara start`, `clara work` and `clara runs`, and answered with `clara allow` or `clara deny`; only a person answers, at most three wait per run, each for ten minutes, and what is left when the agent stops is denied | done against the fake agent of E1, through a real `clara mcp` | `test/integration/dispatch.test.ts`, `test/integration/cli-runs.test.ts`, `test/unit/mcp/permission.test.ts`, `test/unit/ops/asks.test.ts`, `test/unit/conductor/asks.test.ts` |
| The second opinion (D9, D-106): with `review.reviewer` set, a read-only run of that agent after every hand-in, which approves or sends the work back in `agent` mode, and sends back or comments in `human` mode; never the author's own agent, at most `conductor.max_attempts` send-backs, and the author's session resumed with the note | done against the fake agent of E1 | `test/integration/review-agent.test.ts`, `test/integration/cli-start.test.ts`, `test/integration/cli-work.test.ts` |
| Demo 1 (A6, D-111): `clara demo`, three scripted agents working a made-up project's board with Clara's real work loop, worktrees, MCP server and merge, in a temporary folder with its own `CLARA_HOME`; one agent asks a question, one fails its checks and tries again, the lead answers, approves and merges; in a browser, labelled a simulation on every screen, where a person may answer and approve first; `--headless` for CI and `--keep` to look around after. The dependency graph lighting up waits for M6's graph view; requesting changes, rejecting or moving a ticket on the page takes the demo off its script | done | `test/integration/demo.test.ts`, `test/integration/cli-demo.test.ts`, `test/integration/demo-template.test.ts`, `test/unit/conductor/demo.test.ts`; `clara demo --headless` in the packaged install (`scripts/pack-smoke-extra.mjs`) |
| The runs view and the review room (D7, D-116): every run on this machine with its log, followed while it goes; the work waiting for review with its summary, criteria, checks and diff, approved, sent back or rejected from the room; what agents ask, allowed or denied from "needs you" | done; one journey runs a real `clara start` with the fake agent of E1 on the PATH, allowed and approved from the page and merged | `test/e2e/runs.spec.ts`, `test/e2e/work.spec.ts`, `test/unit/web/runs.test.ts`, `test/unit/web/review.test.ts`, `test/unit/web/diff.test.ts`, `test/unit/web/store.test.ts`, `test/unit/web/actions.test.ts` |
| Setting up the conductor (D4, D7, D-117): `clara init` proposes setup commands from the lockfiles it finds, installs that refuse to change the lockfile only; the settings view edits the base branch, what approving does, the limits on a run, the setup commands and the routing rules; a routing rule whose query does not parse is refused when saved; the router command is shown, not offered, and nothing on the page grants trust | done | `test/unit/cli/detect.test.ts`, `test/integration/cli-init.test.ts`, `test/unit/ops/project.test.ts`, `test/unit/web/settings.test.ts`, `test/e2e/settings.spec.ts` |
| Insights (D11, D-118): `clara stats` (throughput, cycle and lead time, time in review and blocked, cumulative flow, sprint velocity), `clara forecast` (a seeded Monte Carlo over daily throughput, for the active sprint, a `--sprint` or a query, with the chance of finishing by the sprint's end), `clara scorecard` (per agent and model: finished, first-pass approval, time, runs, spend, and `--export` of every hand-in as JSON Lines); as `insights.flow`, `insights.forecast` and `insights.scorecard` over REST and the SDK | done | `test/unit/insights/`, `test/unit/ops/insights.test.ts`, `test/integration/cli-insights.test.ts`, `test/fixtures/cli/stats.txt`, `forecast.txt`, `scorecard.txt` |
| Playbooks and decisions (D10, D-119): `clara_knowledge_propose` writes a draft; a person accepts or rejects it with `clara docs accept` and `reject`; `clara docs list` and `show`; `clara docs pages` and `page` read the conventions, specs and retros in `.clara/docs` (D-125); a note written by hand with no front matter counts as accepted; context packs carry up to five accepted notes chosen by ticket, epic, dependency, label and file overlap, each with why, plus `docs/conventions.md` and the files each dependency changed, recorded on its hand-in | done | `test/unit/ops/knowledge.test.ts`, `test/unit/context/notes.test.ts`, `test/unit/ops/context.test.ts`, `test/unit/format/records.test.ts` |
| Replay (D11): `clara board --at <when>`, the board at any past moment replayed from the log, and `board.at` over REST and the SDK; a test replays sixteen changes and finds the board at each moment equal to the board as it was | done | `test/unit/log/replay.test.ts`, `test/unit/ops/insights.test.ts`, `test/integration/cli-insights.test.ts` |
| Replay in the web (D7, D11): the activity view's scrubber, a stop for each moment something changed, the moment in the address, Earlier, Later and a Play that pauses, the changes at the moment listed and the tickets they touched marked; a journey records `clara list` after each of three changes and steps the scrubber back over them, finding each board equal | done | `test/unit/web/replay.test.ts`, `test/e2e/replay.spec.ts` |
| The insights page (D7, D-122): one window of 14, 28 or 90 days, kept in the address, for every part; the headline figures; done each week as bars in points or tickets, a week the window cuts drawn lighter; the tickets in each state as stacked columns by day or week; velocity; the forecast as dates with its chance by the sprint's end and its basis; each agent and model's scorecard; each chart read by pointer or arrow keys, its numbers as a table; it follows the board live | done, in Chromium | `test/unit/web/insights.test.ts`, `test/e2e/insights.spec.ts`, `test/e2e/visual.spec.ts`, `test/e2e/axe.spec.ts`, `test/e2e/phone.spec.ts` |
| The docs view (D7, D-126): the drafts waiting for a person first, then the accepted playbooks and decisions and the pages in `.clara/docs`; the doc chosen kept in the address; a draft accepted or rejected, with an optional reason, each with Undo; which work a note reaches, in words; every note's text sanitised, its title shown as text | done, in Chromium | `test/unit/web/docs.test.ts`, `test/e2e/docs.spec.ts`, `test/e2e/visual.spec.ts`, `test/e2e/axe.spec.ts`, `test/e2e/phone.spec.ts` |
| The graph (D7, D-124): a sprint's or an epic's tickets by a layered layout written by hand, each right of what it waits for, with passes so a line never runs under a ticket and fewer crossings; the work chosen and kept in the address; each ticket's state and lines in words, the arrow keys following the lines; the flight deck while agents work, a ticket wearing its agent's colour with time and spend, and the work done, the spend and the 80% forecast date above it | done, in Chromium | `test/unit/web/graph.test.ts`, `test/e2e/graph.spec.ts`, `test/e2e/visual.spec.ts`, `test/e2e/axe.spec.ts`, `test/e2e/phone.spec.ts` |
| Planning (D10, D-120): `clara idea` shows or saves the idea; `clara plan` starts a read-only run of an agent with the idea and the board, which proposes epics, stories with criteria, sizes, labels and dependencies, suggested sprints, risks and open questions through `clara_plan_propose`, and `--update` proposes changes and tickets now obsolete; the plan is kept on this machine, checked, and reviewed with `clara plan show`, `edit` and `discard` or as a tree beside the idea in the browser; applying puts it on the board as one change, which one undo takes back | done against the fake agent of E1 | `test/unit/model/plan.test.ts`, `test/unit/ops/plan.test.ts`, `test/integration/cli-plan.test.ts`, `test/unit/mcp/plan-run.test.ts`, `test/unit/web/plan-tree.test.ts`, `test/e2e/plan.spec.ts` |
| Browser journeys (E1): 48, in Chromium, against a board made with the CLI and a real `clara serve`, with screenshots compared in both themes; `npm run e2e`, a gate of `npm run ci`, and a job of its own in CI | done | `test/e2e/`; `scripts/e2e.mjs`; D-097 |

The operations run through the library and the command line. Each declares the doors it
will be reachable through (CLI, MCP, REST, SDK); the CLI, MCP and REST doors exist, the
last through `clara serve`. One operation, `verify.record`, is on no door: only `clara verify` records a
result, after running the checks.

## Not built

Nothing below exists yet. Where the brief names a command or a flag for it, that is listed,
and `clara` answers it as an unknown command or flag.

| Area | Commands and features | Milestone |
|---|---|---|
| GitHub native | Linking commits and branches, merge means done, `sync`, `hooks install`, the GitHub Action, `github setup`, `export --static`, `badge` | M7 |
| Hosted | GitHub storage, sign-in, hosted MCP, the Vercel deploy | M8 |
| Many projects | Workspaces (`init --workspace`) and the home view | M9 |
| Reach | Notifications and routines, and their settings in the settings view, templates, importers (`import`, and `init` offering to import issues and TODOs), export to JSON, CSV and Markdown, attachments, `ask`, `do`, `scan`, `split`, `estimate`, live terminal views (`board --watch`, `top`) | M10 |
| Launch kit | The full README, the docs site, release-please on pushes to main | M11 |

The settings for these features (`git`, `notify`, `routines`,
`automations.flag_stale` and `automations.sprint_digest`) are checked when the board is read
and kept as written, and `clara config` changes them, but nothing acts on them until their
milestone. `clara trust` shows `conductor.setup` alongside the checks and asks about both
(D-046); a run runs them in its worktree. `review.mode` works as the rule for who may
approve, and `review.reviewer` names the agent started for a second opinion (D-106). Stale
claims are reported by `clara doctor` and released by `clara doctor --fix` (rule 9) whatever
`flag_stale` says; the switch is for the automation that will flag them on its own.

## Not verified on this machine

- Browsers other than Chromium: the journeys run in Chromium only. Firefox and Safari have
  not been tried.
- Screenshot comparison on Linux and Windows: baselines are per system, and only macOS has
  them now; the Linux set was removed when the runs and review views changed every view's
  navigation (D-116). The next CI run writes it for a person to look at and commit.
- Bun: checked in CI only.
- Disk storage on Linux and Windows: the platform differences are tested here through a
  stubbed platform; the real file systems are covered when hosted CI runs on Linux, macOS
  and Windows.
- Agent CLIs other than Claude Code: not installed here, so `clara setup` for them and their
  adapters are built from their documentation (`docs/VERIFIED.md`, read 2026-11-16) and
  labelled experimental. Whether each sandbox, mode and rule holds as documented is the
  agent's; none has been seen to.
- A Claude Code session that calls Clara's tools through a model: the Claude Code here had no
  sign-in it could use without touching the owner's own settings. Claude Code started the
  plugin's server and listed its tools; the calls were made over the same command
  (`docs/EVIDENCE/M3.md`).
- The release workflow has never run: publishing is a person's step, and its dry run needs
  the `npm` environment a person creates (`docs/LAUNCH-CHECKLIST.md`).
