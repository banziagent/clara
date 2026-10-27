---
id: CLA-61
title: "Review: a second opinion, and approve to a pull request or a merge"
type: story
status: todo
priority: p1
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-59]
rank: i0dd
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T12:16:24Z
---

D9's review: an optional reviewer agent reads the diff in a read-only run, and approving opens a pull request, merges, or does nothing, as on_approve says.

## Acceptance criteria

- [ ] With review.reviewer set, a different agent reads the diff, ticket and criteria in a read-only run and returns its verdict through clara_review
- [ ] Approve opens a pull request with a body from the ticket, merges locally when the checkout is clean, or does nothing, tested with a fake gh
- [ ] Request changes resumes the agent's session with the comments; reject releases the ticket and removes the branch after confirmation
