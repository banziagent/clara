# Launch posts

Drafts for a person to post once the repository is public
([LAUNCH-CHECKLIST.md](LAUNCH-CHECKLIST.md)). Each claim here is in [STATUS.md](STATUS.md);
check the numbers again on the day, and change the wording to sound like you.

## Show HN

**Title:** Show HN: Clara, project management for teams that work with coding agents, in your repo

**Text:**

Clara is a board that lives in your repository as a folder of Markdown files. People use a
CLI or a local web board; coding agents use the same board over MCP. There is no server, no
database and no account.

The part I care about most is the loop. You write the idea and an agent proposes epics and
stories with acceptance criteria, which you review before anything lands. `clara work` hands
ready tickets to agents, each in its own git worktree, in waves that respect dependencies.
An agent that gets stuck blocks its ticket with a question, which shows up in a "Needs you"
list. When it finishes, the board's own checks run on its last commit, and the work comes to
you with its summary, criteria and diff, to approve as a pull request or a local merge, or to
send back.

Some details:

- Every change is one line in an append-only log, so git merges keep both sides, and
  `clara doctor` fixes what a merge leaves behind, like two branches using one ticket number.
- Nothing from a repository's config runs until a person says yes in a terminal, and an
  agent cannot grant that.
- The web board listens on 127.0.0.1 with a key per start. No telemetry.
- A second brain beside the board: notes, tickets, people, your docs and the code they name as
  one linked graph. Handing a ticket in writes a note of what the chat did and what it was
  asked, sprints write their planning and retro notes, and the next chat on related work opens
  with them.
- Sprints with burndown, a Monte Carlo forecast, and a replay of the board at any past moment.
- Importers for Jira, Linear, GitHub issues, Trello, Beads, Backlog.md and Vibe Kanban.
- Optional: a hosted board where every read and write is a GitHub API call with the
  signed-in person's own token, and a GitHub Action.

Claude Code has started Clara's MCP server, and a real headless run claimed a ticket, fixed it
and handed it in. The adapters for Codex, Cursor, Gemini CLI and the rest are written from each
tool's documentation and have not yet run against the real programs; Clara says so when it
starts them.

`npx clara-ipm demo` runs three scripted agents on a throwaway board in a temporary folder.
Apache-2.0. I'd like to hear where the loop breaks for you.

## r/ClaudeAI

**Title:** I built a project board that Claude Code works from: tickets in your repo, worktrees, review before merge

**Text:**

If you run more than one Claude Code session on a project, you end up being the project
manager: what is each one doing, what is it waiting on, and is the work any good?

Clara is a board kept as Markdown files in the repository. `clara setup claude` gives Claude
Code an MCP server with 19 tools: find the next ready ticket, claim it, read its context,
checkpoint, ask a question, and hand it in. There is also a plugin with `/clara:plan`,
`/clara:next`, `/clara:standup` and `/clara:review`.

`clara work` starts Claude Code on ready tickets, each in its own worktree, with a guarded
permission profile by default. A tool outside its rules comes to you to allow or deny. When
it finishes, the board's checks run, and you review the diff in the browser or the terminal.

Every chat leaves a note in the board's second brain when its ticket is handed in, and the next
chat on related work opens with it, so you stop re-explaining the project. I'd like to hear how
it goes on your repository.

It is free and Apache-2.0, with no account and no server. `npx clara-ipm demo` shows the loop
with scripted agents, so you can see it before pointing it at a real repo.

## A short thread

1. Coding agents are good at tickets. They are bad at knowing which ticket, and you are bad at
   keeping track of five of them. Clara is a project board built for that.

2. The board is a folder of Markdown in your repo. People use a CLI or a local web board;
   agents use MCP. No server, no database, no account.

3. `clara work` gives ready tickets to agents, each in its own git worktree, in waves that
   respect dependencies. Stuck agents ask a question instead of guessing.

4. Finished work runs your checks, then waits for you with its criteria and diff. Approve it as
   a PR, merge it locally, or send it back with a note.

5. A second brain the agents keep: each chat's summary, each sprint's planning and retro,
   linked to the tickets, people and code. The next chat starts from it.

6. Sprints, burndown, a forecast, and a replay of the board at any moment, all from the
   board's activity log, kept in your repository.

7. Try it with scripted agents on a throwaway board: `npx clara-ipm demo`. Apache-2.0.
