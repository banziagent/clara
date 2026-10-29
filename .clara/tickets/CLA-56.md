---
id: CLA-56
title: "Agent adapters: the interface, and Claude Code first"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m5, conductor]
epic: CLA-24
rank: i0c9
created: 2026-11-18T12:16:24Z
updated: 2026-11-18T14:13:39Z
started: 2026-11-18T12:48:22Z
completed: 2026-11-18T14:13:39Z
---

The AgentAdapter of D8 and the events every agent's output becomes. Claude Code's command is built from the flags in B7 and checked against its own --help, and its stream is read into those events.

## Acceptance criteria

- [ ] The adapter interface and the normalised events of D8 exist, with a JSON Schema for the run record
- [x] Claude Code's command carries stream-json with --verbose, an explicit permission mode, allowed and disallowed tools, a temporary MCP config, the working agreement, a session id Clara chooses, and turn and spend limits
- [ ] Its parser is tested on recorded streams, including one that breaks off and lines it does not know

## Handoff

Built: the adapter seam (library/conductor/adapter.ts), the Claude Code adapter with its flags per profile (D-099), the run record in .clara/.local/runs (D-100), append in the local store, and the open-consent guard (D-101). Criterion 1 is not ticked as written: D-100 decided against publishing a JSON Schema for the run record; it has a strict zod schema and a version field instead. Criterion 3 is not ticked as written: the streams are hand-written from 2.1.327's format, including a broken one and unknown lines; a real recorded stream comes with the one real run in CLA-65.
