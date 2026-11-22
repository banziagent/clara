---
id: CLA-9
title: Agent names and slugs disagree on reserved device names
type: bug
status: done
priority: p3
points: 1
assignee: agent:claude
labels: [m2, format]
epic: CLA-1
rank: i01t
created: 2026-11-17T18:06:19Z
updated: 2026-11-17T18:35:07Z
started: 2026-11-17T18:33:59Z
completed: 2026-11-17T18:35:07Z
---

`isAgentName` checks Windows device names (CON, NUL, ...) against the whole name, `isSlug` against the part before the first dot. One of them lets through a name the other refuses, and either can end up as a file name.

## Acceptance criteria

- [x] Both use one rule
- [x] A property test checks that no accepted name is a device name on Windows

## Handoff

One device rule, the part before the first dot, shared by slugs and agent names (238ca4f). The property test uses its own device list, superscript COM and LPT included.
