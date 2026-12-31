# Summarize a session-upstream transcript tail

Launch a `general-purpose` subagent with the brief below, substituting `<path>` with `transcript_tail.path`.
Add the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section to the brief as a standalone line.

## Brief

Read `<path>`: the last turns of an interrupted Claude Code session, one JSON object per line; skip a first line that does not parse.

Report, in at most 15 lines:

- What the session was working on, in one sentence.
- The last action it completed.
- Anything it recorded as blocked, deferred, or worked around.
- Any file paths, issue numbers, or branch names it named as still open.

Quote nothing verbatim beyond identifiers, and do not speculate about what should happen next.
