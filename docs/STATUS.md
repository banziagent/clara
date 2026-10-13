# Status

What exists, what is tested, and what is not built. This file is the source of truth for
every claim in the README: a feature is "done" only when it has a test that runs in CI.

Last updated at the end of milestone **M2** (2026-11-17).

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
| Operations engine: retries on conflict, undo, derived events | done | `test/unit/ops/engine.test.ts` |
| Operations registry: 45 operations, each named, described and schema-checked | done | `test/unit/ops/registry.test.ts` and one test file per area in `test/unit/ops/` |
| Doctor: `doctor.check` finds and `doctor.fix` repairs what a merge or a hand edit broke | done | `test/unit/doctor/`, `test/unit/ops/doctor.test.ts` |
| Library public API: `clara` (runs anywhere) and `clara/node` (adds disk storage) | done | `test/unit/core/public-api.test.ts`, `test/unit/core/boundaries.test.ts`, `scripts/pack-smoke-extra.mjs` |
| Budget: board data for 10,000 tickets, warm, under 500 ms (74 ms) | done | `scripts/budgets-library.mjs`; `docs/BENCHMARKS.md` |
| CLI: 50 commands for setup, tickets, flow, sprints, releases and saved views (D4 without the agent and planning commands) | done | `test/integration/cli-lifecycle.test.ts`, `test/unit/cli/` |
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
| Budget: `clara list` on 1,000 tickets under 200 ms (141 ms) | done | `scripts/budgets-library.mjs`; `docs/BENCHMARKS.md` |
| Clara's own remaining work lives on its own board, worked as `agent:claude` and reviewed by its checks | done | `.clara/`; the doctor gate; `docs/DECISIONS.md` D-043 |
| A ticket file that cannot be read is named, not hidden: lists warn, `show` says why, `open` opens it to fix | done | `test/integration/cli-lifecycle.test.ts`; D-069 |
| Security model (D15) for what exists: paths, trusted commands (only a person grants trust), terminal output, secrets in check output, supply chain, privacy; `SECURITY.md` | done | `test/security/`; `docs/SECURITY-MODEL.md` |
| Release workflow: a person starts it, it runs every gate, then publishes with provenance through trusted publishing | built, never run | `test/security/supply-chain.test.ts`; `docs/LAUNCH-CHECKLIST.md` |

The operations run through the library and the command line. Each declares the doors it
will be reachable through (CLI, MCP, REST, SDK); MCP arrives with M3 and the local REST
server with M4. One operation, `verify.record`, is on no door: only `clara verify` records a
result, after running the checks.

## Not built

Nothing below exists yet. Where the brief names a command or a flag for it, that is listed,
and `clara` answers it as an unknown command or flag.

| Area | Commands and features | Milestone |
|---|---|---|
| The agents' door | MCP server (`clara mcp`), the Claude Code plugin and skills, `clara setup <agent>` | M3 |
| The web board | Local server (`clara serve`), board, backlog, ticket, sprint and settings views, live updates | M4 |
| The conductor | Running agents: `agents`, `start`, `work`, `stop`, `runs`, `logs`, `review`; agent adapters; the approval bridge; worktrees per run; `clara demo`; setup commands proposed by `init` | M5 |
| The brain | Planning (`idea`, `plan`, `plan apply`), context packs, playbooks, insights (`stats`, `forecast`, `scorecard`), replay (`board --at`) | M6 |
| GitHub native | Linking commits and branches, merge means done, `sync`, `hooks install`, the GitHub Action, `github setup`, `export --static`, `badge` | M7 |
| Hosted | GitHub storage, sign-in, hosted MCP, the Vercel deploy | M8 |
| Many projects | Workspaces (`init --workspace`) and the home view | M9 |
| Reach | Notifications, routines, templates, importers (`import`, and `init` offering to import issues and TODOs), export to JSON, CSV and Markdown, attachments, `ask`, `do`, `scan`, `split`, `estimate`, live terminal views (`board --watch`, `top`) | M10 |
| Launch kit | The full README, the docs site, release-please on pushes to main | M11 |

The settings for these features (`conductor`, `routing`, `git`, `notify`, `routines`,
`automations.flag_stale` and `automations.sprint_digest`) are checked when the board is read
and kept as written, and `clara config` changes them, but nothing acts on them until their
milestone. `clara trust` already shows `conductor.setup` alongside the checks and asks about
both (D-046), though nothing runs setup commands before M5. `review.mode` works today as the
rule for who may approve; no reviewer agent is started for `agent` mode until M5. Stale
claims are reported by `clara doctor` and released by `clara doctor --fix` (rule 9) whatever
`flag_stale` says; the switch is for the automation that will flag them on its own.

## Not verified on this machine

- Bun: checked in CI only.
- Disk storage on Linux and Windows: the platform differences are tested here through a
  stubbed platform; the real file systems are covered when hosted CI runs on Linux, macOS
  and Windows.
- Agent CLIs other than Claude Code: not installed here.
- Windows timing: `clara list` on 1,000 tickets is reported there, not enforced, until a
  hosted run measures it (D-037, CLA-13).
- The release workflow has never run: publishing is a person's step, and its dry run needs
  the `npm` environment a person creates (`docs/LAUNCH-CHECKLIST.md`).
