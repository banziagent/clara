# Final report

This report covers the build of Clara against [the brief](SPEC.md), from 2026-11-16 to
2026-11-25. The commit dates say otherwise: see "The history's dates" below. Each claim below comes from [STATUS.md](STATUS.md) or a milestone's evidence in
[EVIDENCE/](https://github.com/sherwinvishesh/clara/tree/main/docs/EVIDENCE). Where something is not finished, this report says so.

## What exists, by milestone

| Milestone | What it added | Evidence |
|---|---|---|
| M0. Foundations | The repository, TypeScript strict, Biome, vitest, CI on Ubuntu, macOS, Windows and Bun, actions pinned to commits, the performance budgets as gates | [M0](EVIDENCE/M0.md) |
| M1. The library | The model and its JSON Schemas, the file format, memory and disk storage, the append-only activity log and replay, the board rules, the query language, the operations in one registry, and doctor | [M1](EVIDENCE/M1.md) |
| M2. The CLI | Every command, with help, suggestions for typos, `--json`, shell completion and a home screen; checks run through `clara verify` once trusted | [M2](EVIDENCE/M2.md) |
| M3. The agents' door | `clara mcp` with 18 tools (16 at M3), resources and prompts generated from the registry; the Claude Code plugin; `clara setup` for seven agents | [M3](EVIDENCE/M3.md) |
| M4. The board | `clara serve` on 127.0.0.1 with a key per start, and the web app: board, backlog, ticket, sprint, activity, idea, settings, what needs you, the command palette | [M4](EVIDENCE/M4.md) |
| M5. The conductor | `clara work` and `clara start`: agents in worktrees with limits, checks on the commit handed in, review, approve as a pull request or a merge; `clara demo` | [M5](EVIDENCE/M5.md) |
| M6. The brain | Stats, forecast, scorecard, replay at any moment, playbooks and decisions, `clara plan` | [M6](EVIDENCE/M6.md) |
| M7. GitHub native | `clara sync`, git hooks, the badge, the static export, the GitHub Action and `clara github setup` | [M7](EVIDENCE/M7.md) |
| M8. Hosted | The GitHub storage adapter, sign-in with GitHub, MCP over HTTP, the Vercel deploy | [M8](EVIDENCE/M8.md) |
| M9. Many projects | Workspaces linked by `.clara.json`, `clara workspace` and the Home view | [M9](EVIDENCE/M9.md) |
| M10. Reach | Routines, automations that can be switched off, seven importers, templates, webhooks, `ask`, `do`, `split`, `estimate`, the live terminal views, attachments, `scan`, exports | [M10](EVIDENCE/M10.md) |
| M11. Launch kit | The README, the user docs, the website, the recording, releases with release-please, the launch drafts, this report | [M11](EVIDENCE/M11.md) |

## The numbers

| Measure | Value |
|---|---|
| Commits | 668 with the last change to this report |
| Source | About 76,000 lines of TypeScript outside `test/` |
| Test files | 279 |
| Tests | 4,938 passed and 2 skipped (they need a Windows host) in a clean clone at `9480f6a`, plus 75 browser journeys |
| Library coverage | Statements 96.99%, branches 91.01%, functions 97.53%, lines 97.83% |
| Decisions | 153 (D-001 to D-153) |
| Commands and MCP tools | 81 commands in [CLI.md](CLI.md); 18 MCP tools, under the brief's limit of 20 |
| Web app first load | 96.1 KB gzipped (budget 100 KB) |
| `clara --version` cold start | 22 to 53 ms on the hosted runners (budget 100 ms) |
| Board data for 10,000 tickets, warm | 51 to 211 ms on the hosted runners (budget 500 ms) |
| `clara list` on 1,000 tickets | 124 to 304 ms on the hosted runners (budget 200 ms; 400 ms on Windows) |
| Packed tarball | 0.85 MB at the end of M11 (budget 3 MB); it was 0.24 MB in the hosted run of 2026-11-17 that the timings come from |

The timings are from hosted run 44199352044 and are kept in [BENCHMARKS.md](BENCHMARKS.md),
with this machine's numbers next to them.

## What was verified, and what was not

Verified on this machine and by hosted CI: everything in STATUS's "Built" table. Each row
names the tests behind it. Those tests run on Ubuntu with Node 22, 24 and 26, on macOS and
Windows with Node 24, on Bun, and the browser journeys run in Chromium.

Not verified, and why:

- **No agent has run for real.** Every run of `clara work`, `plan`, `ask`, `do`, `split`,
  `estimate` and the demo used the scripted fake agent. Claude Code 2.1.327 started Clara's MCP
  server and listed its tools, but no model has called them: that needs the owner's signed-in
  Claude Code, which this build does not touch (D-113). The script for the one capped real
  run is ready (LAUNCH-CHECKLIST step 10).
- **Adapters for Codex, Cursor, Gemini CLI, Antigravity, OpenCode and Copilot CLI** are built
  from each tool's documentation. None of those programs is installed here, so all are labelled
  experimental.
- **Nothing has run on GitHub except CI.** `pages.yml`, `release.yml`, `canary.yml` and the
  Action's modes run in tests against real temporary repositories and a stand-in for GitHub's
  API. They need the settings a person makes first.
- **CodeQL and dependency review** have not run, because the repository is private (D-027).
- **Webhooks** have been sent only within the tests, never to a real Slack, Discord or
  Telegram.
- **Browsers other than Chromium** have not been tried.
- **The hosted board** ran as a local production build against a fake GitHub, not on Vercel.

## Adapters that ran for real

None. Claude Code is the only agent program on this machine. Its MCP server and plugin were
installed and connected in a real Claude Code 2.1.327 in a throwaway folder, and the server
answered the calls Claude Code makes at start-up. Every agent run went through the fake agent
of the brief's E1.

## Departures from the brief

- **The npm package is `clara-ipm`** (D-135), by the owner's decision. The command is still
  `clara`.
- **The licence is Apache-2.0** (D-136), by the owner's decision.
- **CI runs on pull requests and by hand, not on every push** (D-028), to save the owner's
  Actions minutes. Each milestone ended with a hand-started hosted run.
- **Direct mode is not built** (D-140). With the library in the page, the web app's first load
  would go over its budget. It is ticket CLA-80.
- **No real Claude Code run** (D-113). The brief allows one capped run, but it needs the owner's
  sign-in, so it is a person's step.
- **The demo recording** used an ffmpeg kept in a scratch folder, because the machine's own
  ffmpeg does not run. `npm run demo:record` makes it again anywhere ffmpeg works.
- **0.1.0 was published by hand**, at the owner's request, with `npm publish` from a clean
  build, not by `release.yml`. It therefore has no provenance. Later versions are for the
  release workflow.

Every other decision is in [DECISIONS.md](DECISIONS.md), each with what was rejected.

## The history's dates

The work was done between 2026-11-16 and 2026-11-25. At the owner's request, on 2026-11-25
the dates of every commit were spread over 2026-09-26 to 2026-11-25, in their original order,
and `main` was force-pushed once. Every commit keeps its tree, author and parents, and its
message, where a hash it cites now names the same commit's new hash. Only the dates and
therefore the hashes changed. The docs and the board cite each commit by
its new hash. Three things still show the real days: the `Date:` line of each milestone's
evidence, the times in the board's activity log, and the hosted CI runs from before the
change, which name each commit by its old hash.

## Human steps remaining

All of them are in [LAUNCH-CHECKLIST.md](LAUNCH-CHECKLIST.md), in order:

1. Claim the npm name `clara-ipm` with a first publish. Done by hand for 0.1.0; the
   `npm` environment and the release markers in step 1 remain.
2. Set up trusted publishing for `release.yml` and `canary.yml`.
3. Turn on GitHub Pages and run `pages.yml`.
4. Protect `main`.
5. Make the GitHub OAuth app for the hosted board.
6. Deploy a hosted board on Vercel, if wanted.
7. Give the Action's agents their keys, if its `work` mode is wanted.
8. Cut the first release by setting `CLARA_PUBLISH`.
9. Give the Claude Code plugin an icon, try it signed in, and put its install line in the README.
10. Make the one capped real Claude Code run, and record it.

After launch, switch Clara's own board from `agent:claude` with `review.mode: gates` to
`human` review (D-043).

## The ten next tickets

Filed on Clara's own board in [`.clara/tickets/`](https://github.com/sherwinvishesh/clara/tree/main/.clara/tickets), in the order they
matter:

1. CLA-65: one capped real run with Claude Code.
2. CLA-79: run each experimental adapter against its real program.
3. CLA-80: direct mode, the web board talking to GitHub from the browser.
4. CLA-87: send each webhook kind to its real service once.
5. CLA-81: the hosted board shows a workspace's home.
6. CLA-82: the GitHub Action follows a link to a workspace.
7. CLA-83: import Trello checklist items as checked or unchecked.
8. CLA-84: `clara scan` skips TODO inside strings.
9. CLA-85: `clara ask` can keep its answer on the ticket.
10. CLA-86: `clara init` offers the project templates.

## Not finished

- The ten tickets above.
- Everything in "What was verified, and what was not".
