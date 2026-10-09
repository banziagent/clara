---
id: CLA-41
title: Text that starts with a dash is read as an unknown flag, and the hint never mentions --
type: bug
status: done
priority: p2
assignee: agent:claude
labels: [m2, review]
epic: CLA-1
rank: i08x
created: 2026-11-17T19:37:51Z
updated: 2026-11-17T22:34:29Z
started: 2026-11-17T22:33:59Z
completed: 2026-11-17T22:34:29Z
---

M2 review #7. cli/args.ts:246. clara add "--help is broken" says Unknown flag.

## Acceptance criteria

- [x] The hint suggests clara <command> -- "<text>" for commands with a rest positional

## Handoff

The hint gives the typed command with -- before the word, shell-quoted, wherever the word would be text; spaced words are named as text read as a flag. D-063; unit, property and CLI tests; six mutations caught.
