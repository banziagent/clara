# Build environment

Recorded on 2026-11-16 at the start of the autonomous build (brief section B2.3).

| Item | Value |
|---|---|
| OS | macOS 26.3 (build 25D125), Darwin 25.3.0, arm64 (Apple Silicon) |
| node | v22.17.1 |
| npm | 11.5.2 |
| bun | not installed |
| git | 2.50.1 (Apple Git-155) |
| Shell | zsh |

## GitHub

`gh auth status`: signed in to github.com as `sherwinvishesh` (keyring), git protocol https,
token scopes `gist`, `read:org`, `repo`, `workflow`.

Remote `https://github.com/sherwinvishesh/clara` exists, is **private**, and was **empty**
(no branches) when work started. `git init -b main` was run locally and `origin` set to it.

## Agent CLIs

| CLI | Installed | Version |
|---|---|---|
| `claude` | yes | 2.1.326 (Claude Code) |
| `codex` | no | |
| `gemini` | no | |
| `agy` | no | |
| `cursor-agent` | no | |
| `opencode` | no | |
| `copilot` | no | |

Consequences:

- Only the Claude Code adapter can be run against a real CLI on this machine. Every other
  adapter is labelled "experimental, not tested against the real CLI" (brief B5).
- Bun is not installed and nothing may be installed globally, so "Bun runs the CLI" is
  proven in CI on Linux, not locally.

## npm name

Checked in the order the brief gives (`npm view <name>`):

| Name | Result |
|---|---|
| `clara` | taken: "Clara.io API wrapper" 0.4.11, `Exocortex/node-clara` |
| `clara-project-management` | free |
| `clara-pm` | free |
| `@sherwinvishesh/clara` | free |
| `clara-ipm` | free (checked 2026-11-24) |

The brief's order gives `clara-project-management`. The owner first chose `clara`, which
belongs to another publisher (D-001), and then **`clara-ipm`**, for Clara intelligent project
management (D-135). `npm view clara-ipm` found nothing on 2026-11-24. Nothing was published.
