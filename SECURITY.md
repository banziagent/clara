# Security

Clara runs on your machine, reads boards written by other people and by agents, and can run
the commands a board names once you trust them. We take problems in any of that seriously.

[`docs/SECURITY-MODEL.md`](docs/SECURITY-MODEL.md) says what Clara protects, from whom, how,
and which test holds each part to it. It also lists what is not built yet.

## Reporting a problem

**Please do not open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub instead:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe what you found. Useful things to include:
   - the Clara version (`clara --version`), Node version and operating system;
   - the steps or a small repository that shows the problem;
   - what an attacker can do with it, and what they need first (a cloned repository, a ticket
     an agent reads, a page open in the browser);
   - any fix you have in mind.

Only the maintainers can see the report. They will confirm they received it, work out a fix
with you in a private advisory, and credit you when it is published, unless you would rather
not be named.

## What counts

Anything that breaks a promise in the security model. Some examples:

- A cloned repository gets Clara to run a command nobody on the machine trusted.
- Input reaches a file outside `.clara/`.
- Ticket text changes what the terminal shows, beyond the text itself.
- A token or key ends up in the board, the log or the output.
- Clara makes a network call.
- An agent moves work to done, or gets a board's commands trusted, without a person.

Problems in the tools Clara is built with are welcome too, but please also report them to
the project they belong to.

## Supported versions

Clara is before 1.0. Fixes go into the newest release only, so please check that the problem
is still there in it.
