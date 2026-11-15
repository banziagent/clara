---
id: CLA-61
title: "Review: a second opinion, and approve to a pull request or a merge"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-59]
rank: i0dd
created: 2026-11-18T12:16:24Z
updated: 2026-11-20T03:20:15Z
started: 2026-11-18T16:52:02Z
completed: 2026-11-20T03:20:15Z
---

D9's review: an optional reviewer agent reads the diff in a read-only run, and approving opens a pull request, merges, or does nothing, as on_approve says.

## Acceptance criteria

- [x] With review.reviewer set, a different agent reads the diff, ticket and criteria in a read-only run and returns its verdict through clara_review
- [x] Approve opens a pull request with a body from the ticket, merges locally when the checkout is clean, or does nothing, tested with a fake gh
- [x] Request changes resumes the agent's session with the comments; reject releases the ticket and removes the branch after confirmation

## Handoff

Done: the second opinion (D-106): with review.reviewer set, a read-only run of a different agent after every hand-in returns its verdict through clara_review, approving or sending back in agent mode and commenting in human mode, at most conductor.max_attempts send-backs. Request changes resumes the author's session with the note (D-104); reject discards the run's worktree and branch after a yes (D-105). Approving through clara serve lands the work as clara approve does (D-115). Left: nothing; GitHub itself is M7.
