---
id: CLA-76
title: Shell completion for PowerShell
type: story
status: todo
priority: p3
labels: [good-first-issue, cli]
rank: i0gp
created: 2026-11-25T08:53:12Z
updated: 2026-11-25T08:53:12Z
---

`clara completion` writes scripts for bash, zsh and fish (`SHELLS` in `cli/completion.ts`). Each is thin: it hands the words typed so far to `clara __complete` and offers what it prints, one per line. PowerShell users on Windows get nothing. A PowerShell script that does the same with `Register-ArgumentCompleter` would give them the same commands, flags and ticket ids.

## Acceptance criteria

- [ ] clara completion powershell prints a script that, loaded with Invoke-Expression or from the profile, completes commands, flags and ticket ids through clara __complete
- [ ] The script passes the typed words to clara as arguments, never through a string PowerShell evaluates, so a ticket title cannot run code
- [ ] test/unit/cli/completion.test.ts covers the new shell, and docs/CLI.md is regenerated
