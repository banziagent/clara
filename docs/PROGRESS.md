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
M0 is in place: toolchain, build, gates, workflows and the docs skeleton. The library holds
only errors, the deterministic environment and the version so far.

## Milestones

- [x] M0. Foundations (`d1d6428`, CI fix `cbffdb7`; hosted CI green on Linux, macOS, Windows and Bun)
- [ ] M1. The library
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

M1, the library. Next three steps:

1. Model types, schemas and the file format (serialiser, fast-path parser, round-trip tests).
2. Storage interface with the memory and disk adapters and the shared conformance suite.
3. Activity log, rules and the operations engine, then the query language and doctor.

## Known problems

- **The npm name `clara` belongs to someone else today.** `npm view clara` on 2026-11-16 shows
  "Clara.io API wrapper" 0.4.11 from `Exocortex/node-clara`. Until the owner obtains the name,
  `npx clara` runs that package, not this one. First step in `docs/LAUNCH-CHECKLIST.md`.

## Unverified

- Bun running the CLI: Bun is not installed locally (D-017). Proven only by the `bun` job in CI.
- CodeQL and dependency review have never run: the repository is private (D-027).
- Agent CLIs other than Claude Code are not installed on the build machine.
