---
id: CLA-49
title: "The local server: clara serve on this machine only"
type: story
status: done
priority: p1
assignee: agent:claude
labels: [m4, server]
epic: CLA-23
rank: i0ap
created: 2026-11-18T05:30:08Z
updated: 2026-11-18T06:02:26Z
started: 2026-11-18T05:30:28Z
completed: 2026-11-18T06:02:26Z
---

`clara serve` starts a Hono app on 127.0.0.1 that serves the web app and a REST door generated from the registry, acting as the person at the keyboard. It is the D15 local server: localhost only, the Host header checked, cross-site writes refused, JSON only, bodies capped, a strict content security policy.

## Acceptance criteria

- [x] It binds to 127.0.0.1 and refuses a request whose Host header is not local
- [x] A write from another site, without JSON, or over 1 MiB is refused with a clear error
- [x] Every operation with the REST door answers at POST /api/ops/<name>, and refusals carry their code and hint
- [x] Every response carries a strict content security policy, nosniff, no referrer and no framing
- [x] An agent actor cannot start it: the board in the browser acts only as a person

## Handoff

The server is built and pushed (fb1f1e4): server/app.ts has the routes and guards, server/http.ts the rules, server/live.ts the Server-Sent Events, cli/serve.ts the command. D-088 records the key and patch design; SECURITY-MODEL has the section. Next: the web app (CLA-51) builds against /api/ops and /api/events.
