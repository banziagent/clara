---
id: CLA-63
title: The runs and review views
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, web]
epic: CLA-24
depends_on: [CLA-59, CLA-61]
rank: i0dt
created: 2026-11-18T12:16:24Z
updated: 2026-11-20T03:32:31Z
started: 2026-11-20T03:20:15Z
completed: 2026-11-20T03:32:31Z
---

The board shows what agents are doing and brings their work to review: a run's events live, the gates, the diff, and the review actions.

## Acceptance criteria

- [x] A runs view lists runs, and a run shows its events live, its attempts, gates and spend
- [x] Review shows the diff, the gates and the criteria, with approve, request changes and reject
- [x] A permission request from a guarded run appears in what needs you with Approve and Deny
- [x] Browser journeys cover review and approve, with axe on both views

## Handoff

Done (D-115, D-116): the runs view lists runs and shows a run's events live with its attempts, gates and spend; the review room shows the diff, gates and criteria with approve, request changes and reject; a guarded run's permission request shows in what needs you with Allow and Deny. Journeys in runs.spec.ts and work.spec.ts, with axe on both views.
