---
id: CLA-73
title: The help for github setup and github action leaves out the routines workflow
type: bug
status: done
priority: p2
labels: [good-first-issue, cli, github]
rank: i0g1
created: 2026-11-25T08:52:40Z
updated: 2026-11-25T09:22:55Z
completed: 2026-11-25T09:22:55Z
---

Clara writes six workflows (`WORKFLOWS` in `cli/github/setup.ts`: validate, sync, routines, work, publish, digest) and the Action has a `routines` mode (`cli/github/action.ts`). The help of `clara github setup` in `cli/commands.ts` names five of them, says `all` writes "all five", and never mentions `routines`; the help of `clara github action` lists every mode but `routines`. `docs/CLI.md` is generated from that help, so it is wrong too.

## Acceptance criteria

- [ ] clara github setup --help names all six workflows, routines among them, and says all writes all six
- [ ] clara github action --help says what the routines mode does
- [ ] docs/CLI.md is regenerated with npm run docs, and a test fails if a workflow in WORKFLOWS is missing from the help
