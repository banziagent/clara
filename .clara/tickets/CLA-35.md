---
id: CLA-35
title: Write the security model and test each item that exists
type: chore
status: in_progress
priority: p1
assignee: agent:claude
labels: [m2, security]
epic: CLA-1
rank: i07l
created: 2026-11-17T19:24:36Z
updated: 2026-11-17T19:24:36Z
started: 2026-11-17T19:24:36Z
---

D15 asks for docs/SECURITY-MODEL.md and one test per item, in test/security/. M1 and M2 built paths, trust, terminal output and the supply chain, but the doc does not exist and test/security/ is empty; the path tests sit in the storage unit tests. Items for later doors (local server, Markdown in the web app, tokens) are listed as not built.

## Acceptance criteria

- [ ] docs/SECURITY-MODEL.md covers every D15 item and says which are built
- [ ] test/security/ has a test per built item, driving the CLI where a user would
- [ ] SECURITY.md points to the model
