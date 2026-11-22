<div align="center">

<img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/media/logo.svg" width="96" height="96" alt="Clara logo: three columns of a board">

# Clara

**Jira tracks work. Clara ships it.**

Project management for software teams that work with coding agents. The board is a folder of
Markdown files in your repository, so there is no server, no database and no account. People
use the command line or a web board; agents use the same board over MCP, claim tickets, work
in their own git worktrees and hand their work in for review.

[![npm](https://img.shields.io/npm/v/clara-ipm?label=npm&color=18181b&logo=npm&logoColor=white)](https://www.npmjs.com/package/clara-ipm)
[![CI](https://github.com/sherwinvishesh/Clara/actions/workflows/ci.yml/badge.svg)](https://github.com/sherwinvishesh/Clara/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-18181b)](https://github.com/sherwinvishesh/Clara/blob/main/LICENSE)
[![Node 22+](https://img.shields.io/badge/node-22%2B-18181b?logo=nodedotjs&logoColor=white)](#install)
[![MCP: 18 tools](https://img.shields.io/badge/MCP-18%20tools-18181b)](https://github.com/sherwinvishesh/Clara/blob/main/docs/MCP.md)
[![Telemetry: none](https://img.shields.io/badge/telemetry-none-2fbf71)](#what-clara-can-and-cannot-do-on-your-machine)

**[Try the demo](#try-it-in-ten-seconds)** ·
**[Getting started](https://github.com/sherwinvishesh/Clara/blob/main/docs/GETTING-STARTED.md)** ·
**[Commands](https://github.com/sherwinvishesh/Clara/blob/main/docs/CLI.md)** ·
**[MCP tools](https://github.com/sherwinvishesh/Clara/blob/main/docs/MCP.md)** ·
**[Concepts](https://github.com/sherwinvishesh/Clara/blob/main/docs/CONCEPTS.md)** ·
**[Status](https://github.com/sherwinvishesh/Clara/blob/main/docs/STATUS.md)** ·
**[Contributing](https://github.com/sherwinvishesh/Clara/blob/main/CONTRIBUTING.md)**

<img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/media/demo.gif" width="960" alt="clara demo in the browser: three scripted agents claim tickets, one asks its lead a question, the checks fail once and pass, and each ticket reaches review and is merged">

</div>

<br>

| | At a glance |
| ---: | --- |
| **1** | folder, `.clara/`, holds the whole board: tickets as Markdown, the history as an append-only log, both merged by git |
| **83** | operations in one registry, behind the command line, the web board, MCP, REST and the TypeScript library alike |
| **18** | MCP tools for agents: find the next ready ticket, claim it, read its context, ask a question, hand it in |
| **7** | coding agents set up by one command, plus a custom adapter for anything with a command line |
| **7** | importers: Jira, Linear, GitHub issues, Trello, Beads, Backlog.md and Vibe Kanban |
| **0** | servers, databases, accounts or telemetry. The web board listens on 127.0.0.1 only |

<br>

## Contents

- [Why Clara](#why-clara)
- [Try it in ten seconds](#try-it-in-ten-seconds)
- [Install](#install)
- [The loop](#the-loop)
- [What you get](#what-you-get)
- [How it compares](#how-it-compares)
- [How it works](#how-it-works)
- [What Clara can and cannot do on your machine](#what-clara-can-and-cannot-do-on-your-machine)
- [Set up your agent](#set-up-your-agent)
- [Use it as a library](#use-it-as-a-library)
- [Hosting](#hosting)
- [Develop](#develop)
- [FAQ](#faq)
- [What is not finished](#what-is-not-finished)
- [Contributing, security and conduct](#contributing-security-and-conduct)
- [Licence](#licence)

## Why Clara

Coding agents are good at tickets. They are bad at knowing which ticket to take, and a person
is bad at keeping track of five of them at once. Run more than one agent on a project and you
become its project manager: what is each one doing, what is it waiting on, and is the work any
good?

Clara starts from three ideas:

1. **The board belongs in the repository.** Tickets are files next to the code, versioned,
   branched and merged with it. Agents read and write them with the same tools they use for
   code, offline, with no account. Nothing is locked in a service.
2. **Agents and people use the same board, by the same rules.** One registry of operations
   sits behind every way in, so an agent over MCP and a person in the browser are held to the
   same rules and leave the same record. No agent can mark its own work done.
3. **Finished work comes to a person to review.** A ticket arrives with its summary, its
   acceptance criteria, the result of the board's checks and the diff. You approve it, send it
   back with a note, or reject it.

## Try it in ten seconds

```sh
npx clara-ipm demo
```

`clara demo` makes a throwaway project in a temporary folder and works its board with
scripted agents and Clara's real work loop: each agent claims a ticket and works in a worktree
of its own, one asks its lead a question, the checks fail once and pass on the second try, and
each ticket reaches review and is merged. The board opens in your browser, labelled a
simulation, until Ctrl-C. No keys, agent or model are needed, and nothing leaves your
machine.

## Install

Clara needs **Node 22 or later**, on Linux, macOS or Windows. Install it in your repository:

```sh
npm install --save-dev clara-ipm
npx clara init           # makes .clara/ and asks what it needs
npx clara add "Send sign-in links" --points 3
npx clara serve          # the web board on 127.0.0.1
```

The package is `clara-ipm`; the command it installs is `clara`. The same package is a
TypeScript library: see [Use it as a library](#use-it-as-a-library).

### Run it from a clone

```sh
git clone https://github.com/sherwinvishesh/Clara.git && cd Clara
npm ci && npm run build
node dist/cli.js demo
```

In another repository, `node <path to Clara>/dist/cli.js init` and `serve` work the same way.

## The loop

**1. Plan.** Write the idea, and `clara plan` has an agent propose epics, stories with
acceptance criteria, sizes and dependencies. Nothing lands until you apply it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/backlog-1440-dark.png">
  <img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/backlog-1440-light.png" width="960" alt="The backlog: epics and stories in rank order, with points, priorities and labels">
</picture>

**2. Start agents.** `clara work` hands ready tickets to the agents you named, each in its own
git worktree, in waves that respect dependencies and the limits you set. Running agents is
experimental: every adapter, Claude Code's included, has so far run only against Clara's
scripted stand-in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/board-1440-dark.png">
  <img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/board-1440-light.png" width="960" alt="The board: tickets in columns from backlog to done, with the agent holding each one">
</picture>

**3. Answer what they ask.** An agent that is stuck blocks its ticket with a question. It shows
up under "Needs you", in `clara`, in the browser and in `clara inbox`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/needs-1440-dark.png">
  <img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/needs-1440-light.png" width="960" alt="Needs you: the questions agents asked, the work waiting for review and the runs waiting for permission">
</picture>

**4. Review.** A finished ticket arrives with its summary, its acceptance criteria, the result
of the board's checks and the diff. Approve it as a pull request or a local merge, send it
back, or reject it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/ticket-1440-dark.png">
  <img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/ticket-1440-light.png" width="960" alt="A ticket in review: its summary, acceptance criteria, checks and history">
</picture>

**5. See where you are.** The sprint with its burndown, insights, a forecast, and every change
in the activity log, which can replay the board as it stood at any moment.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/sprint-1440-dark.png">
  <img src="https://raw.githubusercontent.com/sherwinvishesh/Clara/main/docs/screenshots/sprint-1440-light.png" width="960" alt="The sprint: its goal, burndown and the tickets in it">
</picture>

## What you get

| Part | What it does |
| --- | --- |
| **The command line** | Every board operation people use, from `clara add` and `clara list` to sprints, releases and saved views. Every command takes `--json`, and exit codes are stable. `clara board --watch` and `clara top` redraw as the board changes |
| **The web board** | `clara serve` opens the board, backlog, sprint, dependency graph, activity replay, docs and insights on 127.0.0.1, in light and dark, usable from the keyboard alone, with a command palette |
| **MCP for agents** | `clara mcp` gives any agent that speaks MCP 18 tools, 3 resources and 4 prompts, and the working agreement when it connects. Ticket text reaches agents fenced as information, never as instructions |
| **The conductor** | `clara start` and `clara work` run agents on ready tickets, each in a git worktree of its own, within the limits the board sets on each run and each day. When Claude Code asks for a tool outside its rules, the request comes to you to allow or deny |
| **Review** | The board's checks run on each finished ticket's last commit. Approving lands the work as a pull request with `gh` or as a local merge. An author never approves their own work |
| **Planning** | `clara plan` turns an idea into epics and stories to review; `clara split` and `clara estimate` propose smaller stories and points; `clara ask` answers from an agent that can only read |
| **Sprints and insights** | Burndown, cycle time, a Monte Carlo forecast and a scorecard, all worked out from the activity log |
| **Moving in** | `clara import` previews an export from Jira, Linear, GitHub issues, Trello, Beads, Backlog.md or Vibe Kanban, and makes the tickets only with `--apply`. `clara scan` proposes tickets from TODO comments |
| **Repairs** | `clara doctor` finds what a merge or a hand edit broke, such as one ticket number used on two branches, and `clara doctor --fix` repairs it |
| **GitHub** | An Action that checks the board on pull requests, moves a ticket to done when a commit that closes it lands, makes routine tickets on a schedule and posts digests |

## How it compares

Facts read from each project's own README and GitHub on 2026-11-25. Sources and the exact
wording are in
[`docs/VERIFIED.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/VERIFIED.md#other-tools-read-2026-11-25).
If one of them is out of date, an issue saying so is welcome.

| | Clara | Backlog.md | Vibe Kanban | Multica |
|---|---|---|---|---|
| Where the board lives | Markdown files in your repository | Markdown files in your repository | Its own app, local or on its cloud | PostgreSQL, on its cloud or your servers |
| What you run | A command; the web board on demand | A command, with a terminal and web board | `npx vibe-kanban` | A server, a web app and a database, plus a daemon on each machine that runs agents |
| Starts and supervises agents | Yes, in git worktrees, with review before merge | Not described in its README | Yes, in workspaces | Yes, through its daemon |
| MCP for agents | Yes, 18 tools | Yes | Yes | Not described in its README |
| Sprints | Yes, with burndown and forecast | Milestones | Not described in its README | No, by its own README |
| Static export for Pages | Yes | Yes | Not described in its README | Not described in its README |
| Licence | Apache-2.0 | MIT | Apache-2.0 | Apache-2.0 with added conditions on hosting and branding |
| GitHub stars on 2026-11-25 | new | 7,486 | 28,812 | 57,840 |
| Note | | | Its README says it is sunsetting | |

Jira and Linear are hosted services: the board lives on their servers, not in your repository,
and neither starts coding agents on your machine.

## How it works

```
┌──────────────────────────── your repository ─────────────────────────────┐
│                                                                          │
│   .clara/  tickets, sprints, config, activity log         your code      │
│      ▲                                                        ▲          │
└──────┼────────────────────────────────────────────────────────┼──────────┘
       │ the same files, written the same way                   │ commits
       │                                                        │
┌──────┴──────────────────────────────┐              ┌──────────┴──────────┐
│ Clara library                       │              │ coding agent        │
│ one set of operations,              │◀──── MCP ────│ (Claude Code, Codex │
│ one set of rules                    │  clara mcp   │  and others)        │
└──────▲──────────────▲───────────────┘              └──────────▲──────────┘
       │              │                                         │
  command line   clara serve, 127.0.0.1 only           clara work starts it,
       │              │                                 in a git worktree
      you          browser
```

Every way in, the command line, the web board, MCP, REST and the TypeScript library, calls
the same operations, which apply the same rules and write the same files. Each change is one
line in an append-only activity log, so `git merge` keeps both sides, and `clara doctor`
repairs what a merge leaves behind, such as one ticket number used on two branches.
[`docs/ARCHITECTURE.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/ARCHITECTURE.md)
has the whole picture.

## What Clara can and cannot do on your machine

- **It reads and writes inside your repository**, under `.clara/`, and its own cache under
  `CLARA_HOME` (`~/.clara-pm` by default). Paths from the board are checked, and links out of
  the repository are refused.
- **It runs nothing from a repository until you trust it.** The board's checks, setup commands
  and custom agents run only after a person says yes in a terminal; a changed command asks
  again. An agent cannot grant trust.
- **Agents run with their own controls.** Clara starts Claude Code with a guarded permission
  profile by default, in a worktree of its own, and refuses the profile with no limits. Each
  other agent runs under its own sandbox or policy for that run.
- **The web board listens on 127.0.0.1 only**, with a fresh key each start, and shows ticket
  text as text: no scripts, no raw HTML, images only from your board.
- **It sends nothing unless you set it up.** No telemetry. The network is used only for what
  you configure: git when you sync, webhooks you trust, `gh` when you approve work as a pull
  request, and GitHub when you use the hosted board. The agents you start use the network as
  they do on their own.
- **It does not push for you** unless you ask (`clara sync --push`, or approving as a pull
  request).

[`docs/SECURITY-MODEL.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/SECURITY-MODEL.md)
has the full model and the tests behind it.

## Set up your agent

```sh
npx clara setup claude     # or codex, cursor, gemini, antigravity, opencode, copilot
```

This writes Clara's MCP server into the agent's settings, Clara's skill where it reads skills,
and a short block about the board into `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`. Running it
again changes nothing; `--dry-run` shows what it would write.

| Agent | State |
|---|---|
| Claude Code | Done. The server it writes was started and connected by Claude Code 2.1.327; there is also a Claude Code plugin with `/clara:plan`, `/clara:next`, `/clara:standup` and `/clara:review` |
| Codex, Cursor, Gemini CLI, Antigravity, OpenCode, Copilot CLI | Experimental: built from each tool's documentation, not yet tried against the real program |
| Anything else with a command line | A custom agent in the board's config, trusted like the checks |

`clara agents` shows which agent programs are installed, signed in, and ready to start.

## Use it as a library

Everything the command line does is in the package as a typed library, with no UI and no
argument parsing. Every change goes through the same operation the command line, the web
board and MCP use, so the rules, the activity log and the commit happen the same way.

```ts
import { join } from 'node:path';
import { execute, projectInit, systemEnv, ticketCreate, ticketList } from 'clara-ipm';
import { diskStorage } from 'clara-ipm/node';

const session = { storage: diskStorage(join(process.cwd(), '.clara')), env: systemEnv() };

await execute(projectInit, session, 'sherwin', { key: 'APP', name: 'My app' });
const { value } = await execute(ticketCreate, session, 'sherwin', {
  title: 'Send sign-in links',
  points: 3,
});
console.log(value.ticket.id); // APP-1

const { value: found } = await execute(ticketList, session, 'sherwin', {
  query: 'status:todo points>=3',
});
console.log(found.tickets.map((ticket) => ticket.title)); // [ 'Send sign-in links' ]
```

| Import | What it holds |
| --- | --- |
| `clara-ipm` | The model, the file format, the operations and `execute`, the query language, the doctor, insights and `memoryStorage`. It runs anywhere JavaScript runs |
| `clara-ipm/node` | Adds `diskStorage`, which reads and writes a `.clara` folder with a lock and a journal |
| `clara-ipm/server` | The REST API and live updates behind `clara serve`, as a Hono app |
| `clara-ipm/schemas/*` | JSON Schemas for the board's files, such as `ticket.schema.json` and `config.schema.json` |

The third argument to `execute` is who is acting, as it will appear in the activity log.
Queries are written in Clara's query language,
[`docs/QUERY.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/QUERY.md). The
public API is a semver contract: a test holds it to a list of every name it exports.

## Hosting

Clara needs no server. When a team wants one shared board in the browser:

- **The hosted board**: deploy the same web board on Vercel or any host that runs a `fetch`
  handler. People sign in with GitHub, and every read and write is a GitHub API call made with
  their own token, so the repository stays the only storage. See
  [`docs/HOSTED.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/HOSTED.md). Built
  and tested against a stand-in for GitHub; not yet deployed.
- **A read-only board on GitHub Pages**: `clara export --static` writes the board, sprint,
  graph, activity and insights views as static files.
- **The GitHub Action**: `clara github setup` writes the workflows. They run the published
  package, and have so far run only in tests.

## Develop

```sh
npm ci                  # install
npm run build           # the CLI, the library and the web board into dist/
npm test                # the unit, integration and security suites
npm run e2e             # the browser journeys, in Chromium
npm run ci              # every gate CI runs, in order
```

| Script | What it runs |
| --- | --- |
| `npm run typecheck` | TypeScript in strict mode, no emit |
| `npm run lint` | Biome, for lint and format |
| `npm run test:coverage` | The tests with the coverage gate on the library |
| `npm run budgets` | The performance and size budgets, such as `clara list` on 1,000 tickets under 200 ms |
| `npm run docs` | Writes the generated references (commands, MCP tools, REST) and the Claude Code plugin's files |
| `npm run package` | Packs the tarball and runs the CLI from it in a clean folder |
| `npm run screenshots` | Takes the screenshots in this README |

Built with TypeScript, Preact with signals, zod, Hono and esbuild, and tested with Vitest and
Playwright.

### Project structure

```
library/    the core: model, file format, rules, operations, query language, doctor,
            the conductor that runs agents, importers, insights, exports
cli/        the command line
mcp/        the MCP server: tools, resources and prompts for agents
server/     clara serve and the hosted board: REST, live updates, sign-in
web/        the web board, in Preact
action/     the GitHub Action
plugin/     the Claude Code plugin and Clara's skill
templates/  the demo project, and the GitHub workflows that setup writes
scripts/    the build, the budgets, the docs generator, the site, the demo recording
test/       unit, integration, security and browser tests, with their fixtures
docs/       the user docs, the references, the decisions and the evidence per milestone
```

### Tests

`npm run ci` runs every gate in order: Biome, TypeScript, the docs check, the tests with the
coverage gate, the build, the budgets, the packed tarball's smoke test and the browser
journeys. In a clean clone at the end of the last milestone that was 4,938 tests across 261
files, library coverage above 96% of statements, and 75 browser journeys, with axe checking
every view. CI runs the tests on Linux, macOS and Windows, on Node 22, 24 and 26, and under
Bun.

## FAQ

**Do I need to run a server?**
No. The command line works on the files directly. `clara serve` starts a web board on
127.0.0.1 while you want it.

**What happens when two branches change the board?**
Each ticket is its own file, so most merges touch different files and need nothing. The
activity log is merged by git keeping both sides. When both branches changed the same ticket,
`clara doctor --fix` keeps the newer version and repairs the rest.

**Can I use Clara without any agents?**
Yes. It is a full board for people: tickets, sprints, releases, a web board, insights and
GitHub sync. Agents are optional.

**What does it cost?**
Clara is free and open source. Agent runs are billed by the agent's vendor, on your account,
and the board limits what each run and each day may spend.

**Can I edit the ticket files by hand?**
Yes. They are Markdown with front matter. Clara keeps keys it does not know and writes files
the same way every time, so hand edits survive.

More in [`docs/FAQ.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/FAQ.md).

## What is not finished

[`docs/STATUS.md`](https://github.com/sherwinvishesh/Clara/blob/main/docs/STATUS.md) lists what
exists, what is experimental and what is not built, each with the test behind it. In short:

- Every agent adapter, Claude Code's included, has so far run only against Clara's scripted
  stand-in. Running agents is experimental until a real run is recorded.
- The hosted board and the GitHub Action are built and tested, and have not yet run for real.
- The browser journeys run in Chromium only.

## Contributing, security and conduct

- **[CONTRIBUTING.md](https://github.com/sherwinvishesh/Clara/blob/main/CONTRIBUTING.md)**:
  setup, the gates every pull request runs, and good first issues, kept as tickets on Clara's
  own board.
- **[SECURITY.md](https://github.com/sherwinvishesh/Clara/blob/main/SECURITY.md)**: how to
  report a vulnerability privately.
- **[CODE_OF_CONDUCT.md](https://github.com/sherwinvishesh/Clara/blob/main/CODE_OF_CONDUCT.md)**:
  the Contributor Covenant, version 2.1.
- **Clara's roadmap is a Clara board**, in
  [`.clara/`](https://github.com/sherwinvishesh/Clara/tree/main/.clara). Its next tickets,
  sprints and history are there.

## Licence

Clara is licensed under the **Apache License, Version 2.0**. See
[LICENSE](https://github.com/sherwinvishesh/Clara/blob/main/LICENSE) and
[NOTICE](https://github.com/sherwinvishesh/Clara/blob/main/NOTICE). The published package
bundles third-party software, each under its own licence, listed in
`dist/THIRD-PARTY-LICENSES.txt`.

<div align="center">
<br>

Made by **[Sherwin Vishesh Jathanna](https://github.com/sherwinvishesh)**

Copyright © 2026 Sherwin Vishesh Jathanna

</div>
