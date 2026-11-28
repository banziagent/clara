# Claude Code output

Streams in the shape `claude -p --output-format stream-json --verbose` prints, one JSON
message per line, for the adapter's parser tests (`test/unit/conductor/claude.test.ts`).

These are written by hand from the format Claude Code 2.1.327 prints, with made-up ids,
paths and amounts. A run against the real CLI is recorded separately, with its account
details removed (see `docs/EVIDENCE/M5.md`).

- `success.jsonl`: a hook line before `init`, text, tool calls, a subagent, a retry, unknown
  message types, and a successful result.
- `denied.jsonl`: a push the rules refused, reported in the result.
- `max-turns.jsonl`: the turn limit reached.
- `budget.jsonl`: the spend limit reached, on a resumed session.
- `broken.jsonl`: output that stops part way, with a line that is not JSON.
- `api-error.jsonl`: a `success` result that is an error all the same.

`transcript.jsonl` is in the shape of the transcript an interactive chat writes, which Claude
Code names to its Stop hook as `transcript_path`, for `test/unit/cli/transcript.test.ts`: one
message written as two lines with the same id, a subagent's message on another model, a
`<synthetic>` message with no usage, and lines that do not read. The shape was checked
against a real transcript on Claude Code 2.1.332, by its keys alone.
