---
id: CLA-45
title: Lists hide a ticket they cannot read, without a word
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i09t
created: 2026-11-17T23:10:45Z
updated: 2026-11-17T23:11:35Z
started: 2026-11-17T23:10:45Z
completed: 2026-11-17T23:11:35Z
---

M2 review #5 follow-up. `list`, `board`, `search`, `next` and the other lists drop a ticket whose file cannot be read and say nothing, and `clara open` refuses it, though editing the file is how it gets fixed.

## Acceptance criteria

- [x] Every operation that lists or counts tickets warns once when ticket files cannot be read, and --quiet drops it
- [x] clara open opens an unreadable ticket's file, or prints its path, saying why it cannot be read
- [x] A lifecycle test covers each command, mutation-checked, and D-069 records it

## Handoff

Lists warn through tx.warnUnreadable (library/ops/tx.ts) from ticket.list, ticket.next, activity.inbox, sprint list/show/start/close and release list/ship. The CLI context prints each warning once per command (cli/run.ts warn); the home screen calls silently and keeps its own line. clara open falls back to the unreadable file's path (cli/custom.ts unreadableFile). D-069; lifecycle test in cli-lifecycle.
