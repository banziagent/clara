---
id: GEN-40
title: "Fix: sign-in fails when the code starts with 0"
type: bug
status: blocked
priority: p0
points: 0.5
assignee: sherwin
labels: [auth, good first issue, "c#", "area:auth"]
epic: GEN-4
parent: GEN-12
sprint: S2
release: v0.2.0
depends_on: [GEN-9, GEN-12]
links:
  relates: [GEN-7]
  duplicates: [GEN-3]
due: 2026-12-01
rank: hzzz
branch: clara/gen-40-fix-leading-zero
pr: "128"
blocked_reason: Waiting on the mail provider's sandbox key
blocked_question: "Which provider: Postmark or SES?"
created: 2026-11-16T18:02:11Z
updated: 2026-11-18T10:00:00Z
started: 2026-11-17T09:31:55Z
estimate_source: planning poker
customer:
  name: Acme
  seats: 40
reports: [{"from": "support", "count": 3}]
---

Codes are stored as numbers, so `042917` becomes `42917` and never matches.

## Acceptance criteria

- [ ] A code with a leading zero signs the person in
- [ ] Codes are compared as text everywhere
