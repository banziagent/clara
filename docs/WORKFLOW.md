# Working with Clara day to day

How a team uses Clara once it is set up: plan the work in a chat, run a sprint, hand tickets to
agents, review what they hand in, and keep the project's memory as you go. Each step works in
the browser, in a terminal and in a chat with your agent. Pick whichever you like.

Start with [GETTING-STARTED.md](GETTING-STARTED.md) if Clara is not installed yet.

## The loop

1. **Idea.** Write down what the project is for, in your own words.
2. **Plan.** An agent turns the idea into epics, stories and sprints. You edit the plan, then
   apply it.
3. **Sprint.** Start a sprint with the tickets you commit to.
4. **Work.** Open a chat on a ticket, or let agents work the ready tickets on their own.
5. **Review.** Read what each ticket hands in, then approve it or send it back.
6. **Remember.** Clara files a note for each chat, meeting and sprint in the brain, so the next
   chat starts with what the last one learned.

## 1. Write the idea

The idea is `.clara/idea.md`: what you are building, who it is for and what it must do. Write it
on the board's Plan page, in your editor, or from a file:

```sh
clara idea --from notes/idea.md
```

Every agent reads the opening of the idea before it starts a ticket, so keep it short and true.

## 2. Plan with a chat

In Claude Code, in the repository, after `clara setup claude`, say:

```text
Use Clara to plan this project.
```

The chat reads the idea and the tickets already on the board. Then it proposes a plan: epics,
stories with acceptance criteria, points, labels, dependencies, a split into sprints, the risks
and the open questions. The board's Plan page shows the plan for you to edit. Apply it there, or
tell the chat yes in your own words. The chat passes those words on, and the log keeps them.
Nothing reaches the board until a person agrees, and applying it makes every ticket in one
commit.

Without a chat, a terminal does the same:

```sh
clara plan                 # an agent proposes a plan, read-only
clara plan show            # read it
clara plan edit S3 --points 2
clara plan apply           # every ticket, in one commit
```

Later, `clara plan --update` compares the idea with the board and proposes what to add, change
and archive.

### Tickets people wrote

A ticket written in a hurry ("fix login") can be refined. The agent rewrites it with a plain
description and acceptance criteria, and keeps what the person wrote in an Original section:

```sh
clara refine 12
clara plan apply
```

On the board, a ticket nobody has refined shows **Not refined yet**, and its page has a **Refine
with Claude** button.

## 3. Run a sprint

```sh
clara sprint create "Sign-in week" --goal "People can sign in" --end 2026-12-04
clara edit 12 --sprint S3
clara sprint start S3
```

Starting the sprint records its commitment: the open tickets and points in it at that moment. It
also files a planning note in the brain's `meetings/` folder. In a chat, ask the agent to make,
start or close a sprint. It shows you what will change and asks first.

The board's Sprint page has the burndown and the scope changes. When a chat changes a ticket's
sprint, points or priority, it asks you why and records the reason in the log.

Closing the sprint records what was done, and takes unfinished tickets out of it, or carries
them into the next one. It also files a retro note with the numbers, and leaves room for what
went well and what to change:

```sh
clara sprint close --into S4
```

## 4. Work the tickets

### In a chat

```sh
clara start 12 --model sonnet --effort high
```

Claude Code opens on the ticket in a git worktree of its own, on the ticket's branch, with the
board's context as its first message. That context is the ticket, the acceptance criteria, the
idea, the project's `## Now`, and the brain's notes on this ticket, its epic and its
dependencies. You work with it as in any chat. It saves progress on the board, pushes the branch,
opens a pull request and hands the ticket in. It may not merge, force-push or push to the base
branch.

On the board, a ticket's page has the same thing as **Start in terminal**, with a choice of
agent, model and effort, or a command to copy. Starting a ticket again carries its last chat on.
That chat gets a short note on what changed since: review notes, answers and comments.

Codex, Gemini CLI, Cursor, Copilot and Antigravity open chats the same way, with
`--agent codex` and the rest.

### On their own

```sh
clara work --dry-run       # the plan, wave by wave
clara work                 # every ready ticket, several at once, in dependency order
clara runs                 # what is running
clara logs 12 -f           # one run's output, as it comes
```

Each run works in its own worktree. When it ends, the board's checks run on its last commit. A
ticket whose checks pass goes to review. A failing ticket gets told what failed and tries again,
up to the board's limit. An agent that asks a question blocks its ticket and ends the run.
Answer it and start the ticket again:

```sh
clara answer 12 "Fifteen minutes"
clara start 12 --headless
```

[CONDUCTOR.md](CONDUCTOR.md) covers routing, limits, spend and permissions.

## 5. Review

`clara inbox` lists what waits for you: questions, work in review and mentions. For each ticket
in review:

```sh
clara review 12                                    # summary, checks, criteria, the diff
clara approve 12                                   # done, and the work lands
clara request-changes 12 "Links must not work twice"
```

The board's Review page shows the same, with the checks GitHub ran, a link to the ticket's chat,
and a Stop button for a run still going. Approving opens a pull request by default. The board
can merge locally instead, or land nothing. [REVIEW.md](REVIEW.md) has the details.

## 6. Keep the memory

Clara writes most of the memory by itself:

| When | What the brain gets |
| --- | --- |
| A ticket is handed in | A note in `conversations/`: the summary, files, checks, questions and answers, with a round for each hand-in. |
| A sprint starts | A planning note in `meetings/`, with the goal and the commitment. |
| A sprint closes | A retro note in `meetings/`, with the numbers. |
| A plan is applied | A note in `phases/` for each sprint, linked to its tickets. |
| `clara standup --save` | Today's note in `daily/`: done, in review, in progress and blocked. |
| `clara meeting` | Any other meeting, with who was there and the tickets it was about. |

```sh
clara standup --save
clara meeting "Design review" --type review --with ana,raj --tickets 12,14 --from notes.md
```

In a chat, paste the notes of a meeting and ask the agent to capture it. Set
`brain.remember: false` in the config to stop the automatic notes.
[BRAIN.md](BRAIN.md) explains the brain itself.

## A week, in short

| Day | What happens |
| --- | --- |
| Monday | Plan in a chat, apply the plan, start the sprint. The planning note is filed. |
| Each morning | `clara standup --save`, then answer what `clara inbox` lists. |
| During the day | Open chats on tickets, or leave `clara work --watch` running. Review what comes in. |
| Friday | Close the sprint. Read the retro note, and fill in what went well and what to change. |
