---
id: CLA-2
title: Record the CLI's design decisions
type: chore
status: done
priority: p1
points: 2
assignee: agent:claude
labels: [m2, docs]
epic: CLA-1
rank: i009
created: 2026-11-17T18:06:18Z
updated: 2026-11-17T19:21:11Z
started: 2026-11-17T19:03:52Z
completed: 2026-11-17T19:21:11Z
---

M2 made choices that live only in commit messages. Each gets a DECISIONS entry with what was decided, why, and what was rejected: verify brought forward from M5, where trust is stored, verify refusing a dirty checkout, complete defaulting to HEAD, bare `clara` as the home screen, `open` without a terminal, "Nothing to do", search matching each word, the prefix rule for short aliases, the order an actor is found in, the hand-written tokenizer, worktrees, output conventions, non-interactive init, and the storage lock and journal.

## Acceptance criteria

- [x] Each decision above has an entry in docs/DECISIONS.md, or is folded into an existing one with a note
- [x] No entry describes behaviour the code does not have

## Handoff

DECISIONS records the CLI choices M2 made: D-006 rewritten for the tokenizer, D-045 to D-058 added. A fact-check against the code and real runs found one bug (CLA-33) and five sentences that said more or less than Clara does; all now match.
