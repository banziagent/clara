# Status

What exists, what is tested, and what is not built. This file is the source of truth for
every claim in the README: a feature is "done" only when it has a test that runs in CI.

Last updated at the end of milestone **M1** (2026-11-17).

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

The operations run through the library today. Each declares the doors it will be reachable
through (CLI, MCP, REST, SDK), but only the library door exists until the CLI (M2) and the
MCP server (M3) are built.

## Not built

| Area | Milestone |
|---|---|
| CLI commands | M2 |
| MCP server, plugin, skills, agent setup | M3 |
| Web board and local server | M4 |
| Conductor, adapters, review flow, demo | M5 |
| Planning, context packs, playbooks, insights, replay views | M6 |
| Git linking, GitHub Action, static export | M7 |
| Hosted app, GitHub storage, sign-in | M8 |
| Workspaces | M9 |
| Notifications, routines, importers, attachments | M10 |
| README, docs site, release workflows | M11 |

## Not verified on this machine

- Bun: checked in CI only.
- Disk storage on Linux and Windows: the platform differences are tested here through a
  stubbed platform; the real file systems are covered when hosted CI runs on Linux, macOS
  and Windows.
- Agent CLIs other than Claude Code: not installed here.
