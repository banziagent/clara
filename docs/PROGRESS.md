# Progress

Resume protocol: read `SPEC.md`, `PLAN.md`, this file and `DECISIONS.md`, run `npm run ci`,
then continue from "In flight". Never start over.

Working rules set by the owner during the build: commit small and push often; no co-author
trailer on commits; hosted CI is not run on every push, only by hand when a milestone is done
(`gh workflow run ci.yml --ref main`, D-028). `npm run ci` must pass locally before each push.

## State of the world

Build started 2026-11-16 in an empty folder against an empty private remote. The brief is
saved verbatim in `docs/SPEC.md`. The npm name is `clara` by the owner's decision (D-001); that
name is held by another publisher today, so nothing can be published until it is obtained.

The library (M1) is built: the model and its JSON Schemas, the file format, memory and disk
storage, the activity log and replay, the board rules, the query language, 45 operations in
one registry, and doctor. It has 2,016 tests over 53 files with 98% line coverage, and the
public API is held to a golden list of names. Nothing reaches a person yet except
`clara --version`: the CLI that puts the operations in front of people is M2.

## Milestones

- [x] M0. Foundations (`d1d6428`, CI fix `cbffdb7`; hosted CI green on Linux, macOS, Windows and Bun)
- [ ] M1. The library (built `e0ba4e6`..`844cf88`; closing: review fixes and hosted CI)
- [ ] M2. The CLI
- [ ] M3. The agents' door
- [ ] M4. The board
- [ ] M5. The conductor
- [ ] M6. The brain
- [ ] M7. GitHub native
- [ ] M8. Hosted
- [ ] M9. Many projects
- [ ] M10. Reach
- [ ] M11. Launch kit

## In flight

Closing M1. Next steps:

1. `docs/FORMAT.md`, the reference for every file in `.clara`, with a test that keeps it in
   step with the model.
2. Fix the real problems from the fresh-eyes review; record it in `docs/EVIDENCE/M1.md`.
3. Run hosted CI by hand and record the result, then start M2 (the CLI).

## Known problems

- **The npm name `clara` belongs to someone else today.** `npm view clara` on 2026-11-16 shows
  "Clara.io API wrapper" 0.4.11 from `Exocortex/node-clara`. Until the owner obtains the name,
  `npx clara` runs that package, not this one. First step in `docs/LAUNCH-CHECKLIST.md`.
- **Large commits on macOS are slow.** Disk storage fsyncs every file it writes, and on macOS
  that is a full flush of about 3.5 ms a file. Everyday operations write one to three files
  and do not notice; a migration of a 10,000-ticket board would take about 35 seconds.
  Follow-up: issue the fsyncs of one commit in parallel (measured 2 to 3 times faster).
  Numbers in `docs/BENCHMARKS.md`.

## Unverified

- Bun running the CLI: Bun is not installed locally (D-017). Proven only by the `bun` job in CI.
- CodeQL and dependency review have never run: the repository is private (D-027).
- Disk storage on real Linux and Windows file systems: tested here through a stubbed
  platform, and on the real ones only when hosted CI runs. Hosted CI last ran at `cbffdb7`.
- Agent CLIs other than Claude Code are not installed on the build machine.
