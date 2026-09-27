---
id: GEN-12
title: Add email sign-in
type: story
status: in_progress
priority: p1
points: 3
assignee: agent:claude
labels: [auth, backend]
epic: GEN-4
sprint: S2
depends_on: [GEN-9]
branch: clara/gen-12-add-email-sign-in
created: 2026-11-16T18:02:11Z
updated: 2026-11-17T09:40:03Z
started: 2026-11-17T09:31:55Z
---

People sign in with an email and a one-time code. No passwords.

## Acceptance criteria

- [x] Requesting a code sends one email, limited to 5 per hour
- [ ] A correct code creates a session that lasts 30 days
- [ ] A wrong or expired code shows a clear error

## Handoff

The code-request endpoint is done and tested. Next: session creation in
src/auth/session.ts. The mailer is stubbed in tests with MAIL_TRANSPORT=memory.
