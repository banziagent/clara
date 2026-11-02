---
id: CLA-61
title: "Review: a second opinion, and approve to a pull request or a merge"
type: story
status: in_progress
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-59]
rank: i0dd
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T17:16:14Z
started: 2026-11-18T16:52:02Z
---

D9's review: an optional reviewer agent reads the diff in a read-only run, and approving opens a pull request, merges, or does nothing, as on_approve says.

## Acceptance criteria

- [ ] With review.reviewer set, a different agent reads the diff, ticket and criteria in a read-only run and returns its verdict through clara_review
- [x] Approve opens a pull request with a body from the ticket, merges locally when the checkout is clean, or does nothing, tested with a fake gh
- [ ] Request changes resumes the agent's session with the comments; reject releases the ticket and removes the branch after confirmation

## Handoff

Done: ticket.review, clara review, approve landing as a pull request (fake gh, bare remote) or a local merge, reject discarding the run's worktree and branch after a yes (D-105, commits c807ac9 and db0f6e3). Left: the reviewer agent for review.reviewer (refactor callAgent into conductor/call.ts, a review mode for the fake agent, a read-only run returning its verdict through clara_review), and a test that request-changes resumes the agent's session with the note.
