# Status

What exists, what is tested, and what is not built. This file is the source of truth for
every claim in the README: a feature is "done" only when it has a test that runs in CI.

Last updated at the end of milestone **M0** (2026-11-16).

| Area | State | Proof |
|---|---|---|
| Toolchain, build, gates, CI workflows | done | `npm run ci`; `docs/EVIDENCE/M0.md` |
| `clara --version`, `--help`, unknown command exits 2 | done | `test/unit/cli/run.test.ts`, `scripts/pack-smoke.mjs`, `scripts/budgets.mjs` |
| Library: errors with code, message and hint | done | `test/unit/core/errors.test.ts` |
| Library: deterministic clock, ids and randomness | done | `test/unit/core/env.test.ts` |
| Library: model, file format, storage, rules, log, query, operations, doctor | not built | M1 |
| CLI commands | not built | M2 |
| MCP server, plugin, skills, agent setup | not built | M3 |
| Web board and local server | not built | M4 |
| Conductor, adapters, review flow, demo | not built | M5 |
| Planning, context packs, playbooks, insights, replay | not built | M6 |
| Git linking, GitHub Action, static export | not built | M7 |
| Hosted app, GitHub storage, sign-in | not built | M8 |
| Workspaces | not built | M9 |
| Notifications, routines, importers, attachments | not built | M10 |
| README, docs site, release workflows | not built | M11 |

## Not verified on this machine

- Bun: checked in CI only.
- Agent CLIs other than Claude Code: not installed here.
