---
id: CLA-31
title: complete tells you to wait for a reviewer after the checks approved
type: bug
status: done
priority: p1
points: 1
assignee: agent:claude
labels: [m2, cli, gates]
epic: CLA-1
rank: i06p
created: 2026-11-17T18:12:25Z
updated: 2026-11-17T18:16:32Z
started: 2026-11-17T18:12:25Z
completed: 2026-11-17T18:16:32Z
---

Found working CLA-10 on this board. With review.mode gates, `clara complete` hands the ticket in and Clara approves it in the same commit, but the CLI prints "(in review, agent:claude)" and "A reviewer approves with: clara approve CLA-10". The ticket is done. The output describes the state before Clara's own change, not after.

## Acceptance criteria

- [x] complete prints the ticket's state after the whole operation, and says the checks approved it
- [x] A golden file covers complete under gates review

## Handoff

The engine returns the ticket as committed (asCommitted, after derive and plan), and complete says when the checks approved it. Golden file complete-gates.txt.
