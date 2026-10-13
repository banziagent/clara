# Progress

Resume protocol: read `SPEC.md`, `PLAN.md`, this file and `DECISIONS.md`, run `npm run ci`,
then continue from "In flight". Never start over. The work itself is on Clara's own board:
`CLARA_HOME=<a temporary folder> node dist/cli.js list` after `node scripts/build.mjs`.

Working rules set by the owner during the build: commit small and push often; no co-author
trailer on commits; hosted CI is not run on every push, only by hand when a feature or a
milestone is done (`gh workflow run ci.yml --ref main`, D-028). `npm run ci` must pass in a
clean checkout before each push.

## State of the world

Build started 2026-11-16 in an empty folder against an empty private remote. The brief is
saved verbatim in `docs/SPEC.md`. The npm name is `clara` by the owner's decision (D-001); that
name is held by another publisher today, so nothing can be published until it is obtained.

**The library (M1)** is the model and its JSON Schemas, the file format, memory and disk
storage, the activity log and replay, the board rules, the query language, the operations in
one registry, and doctor. The public API is held to a golden list of names.

**The command line (M2)** puts the library in front of people and scripts: 50 commands, from
`clara init` to `clara release ship`, with help, suggestions for typos, `--json` for
scripts, colour that respects `NO_COLOR`, shell completion, and a home screen. A board's
checks run through `clara verify` once a person on the machine has trusted them, and with
`review.mode: gates` a ticket is approved when they pass on its commit. Proof: 31 scripted
lifecycles and 21 golden files (`docs/EVIDENCE/M2.md`).

**The security model (D15)** is written in `docs/SECURITY-MODEL.md` for what exists: paths,
commands and trust, control characters in the terminal, secrets in what checks print, the
review gate, the supply chain and privacy, each with tests under `test/security/`. The local
server, Markdown in the browser and tokens come with the milestones that build them.

**Clara's own work is on Clara's board** (D-043): an epic per milestone, worked as
`agent:claude` with `review.mode: gates`. The maintainers should switch it to `human` after
launch (D-043, "For the maintainers").

Nothing for agents yet: MCP, the plugin and `clara setup` are M3.

## Milestones

- [x] M0. Foundations (`d1d6428`, CI fix `cbffdb7`)
- [x] M1. The library (`e0ba4e6`..`844cf88`, review fixes to `95eb7d7`; `docs/EVIDENCE/M1.md`)
- [x] M2. The CLI (`11759b6`..the commit closing CLA-12; `docs/EVIDENCE/M2.md`)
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

M3, the agents' door: epic CLA-14 on the board. In order:

1. CLA-19: one working agreement of ten rules, sent everywhere (D6).
2. CLA-15: the operations as MCP tools over stdio, from the registry, 20 or fewer (D5).
3. CLA-16: MCP resources and prompts.
4. CLA-17: MCP conformance over stdio.
5. CLA-18: `docs/MCP.md`, generated.
6. CLA-20: the Claude Code plugin in `plugin/`, with a marketplace file at the root.
7. CLA-21: `clara setup <agent>`.
8. CLA-22: load the plugin in a real Claude Code, once, in a throwaway folder.

## Known problems

- **The npm name `clara` belongs to someone else today.** `npm view clara` on 2026-11-16 shows
  "Clara.io API wrapper" 0.4.11 from `Exocortex/node-clara`. Until the owner obtains the name,
  `npx clara` runs that package, not this one. First step in `docs/LAUNCH-CHECKLIST.md`.
- **Large commits on macOS are slow.** Disk storage fsyncs every file it writes, and on macOS
  that is a full flush of about 3.5 ms a file. Everyday operations write one to three files
  and do not notice; a migration of a 10,000-ticket board would take about 35 seconds.
  Follow-up: issue the fsyncs of one commit in parallel (measured 2 to 3 times faster).
  Numbers in `docs/BENCHMARKS.md`.
- **The CLI's own coverage is not gated.** The gate covers `library/`, as the brief asks. The
  CLI was measured once at 93% of lines and 85% of branches (`docs/EVIDENCE/M2.md`).

## Unverified

- Bun running the CLI: Bun is not installed locally (D-017). Proven only by the `bun` job in CI.
- CodeQL and dependency review have never run: the repository is private (D-027).
- `release.yml` has never run: publishing is a person's step, and its dry run needs the `npm`
  environment a person creates (`docs/LAUNCH-CHECKLIST.md`).
- Windows and Linux are proven only by hosted CI, which runs by hand. Results are in each
  milestone's evidence.
- Agent CLIs other than Claude Code are not installed on the build machine.
