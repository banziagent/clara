---
id: CLA-59
title: "Dispatch: one ticket from todo to review"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
depends_on: [CLA-56, CLA-57, CLA-58]
rank: i0cx
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T16:48:36Z
started: 2026-11-18T14:47:35Z
completed: 2026-11-18T16:48:36Z
---

clara start <id>: route the ticket, make the worktree, claim it for the agent, build the prompt with ticket text fenced as data, run the agent, run the gates on its commit, retry with what failed, and bring it to review verified or blocked with the reason.

## Acceptance criteria

- [x] Routing picks the assignee, then the first matching rule, or a router command a person trusted
- [x] The gates run on the exact commit; a failure resumes the agent with what failed, up to max_attempts, then blocks with the reason
- [x] A blocked run ends, and answering resumes the same session
- [x] Every path is tested with the fake agent: succeed, fail then fix, block, permission, hang, crash, over budget
- [x] Each run ends with one run_finished event carrying its duration, spend and outcome

## Handoff

Dispatch is in library/conductor/dispatch.ts and clara start in cli/start.ts. Every way a run ends is tested with the fake agent in test/integration/dispatch.test.ts; the command in test/integration/cli-start.test.ts. A resumed session the agent lost starts afresh with the whole ticket. Next: clara work, stop, runs and logs (CLA-60).
