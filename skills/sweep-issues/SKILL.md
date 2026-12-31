---
name: sweep-issues
description: Surveys open GitHub issues for finished, obsolete, duplicate, partly done, or outdated ones, stores the candidates, and closes or edits only what the user approves.
user-invocable: true
model: sonnet
---

User flags (the rest: `bin/sweep-issues.sh --help`):

- `--light`: no semantic sweep; ask about the stored candidates.
- `--survey-only`: store the candidates, ask nothing.
- `--dry-run`: store and write nothing.
- `--deep-count N`: issues to verify in depth.

## Procedure

Read `rules/github-issues.md` before SI-1.

SI-1. Run `node "$AGENTS_MAIN_ROOT/skills/sweep-issues/scripts/sweep-issues-driver.js" --at start --session <session-id>`.
   - With user flags, write them verbatim to a file as a JSON list of strings and add `--input <file>`.
   - Follow what each call prints, in order; its question uses `metadata.source=sweep-issues.apply-candidates`.
SI-2. On `ACTION=launch-auditors`, launch one `sweep-issues-auditor` per `DISPATCH=<k>` line, in parallel, each with a JSON object as its prompt:
   - `dispatch_directive`: the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
   - `batch_file`: the first path of that line.
   - `agents_main_root`: the absolute path of `$AGENTS_MAIN_ROOT`.

## Rules

- Change nothing on GitHub before the user approves it.
- Close and edit only through the printed command, never with `gh issue close` or `gh issue edit`.
- Never answer a question for the user, and never turn an unclear answer into an approval.
- Pass `--survey-only` when no user is present to answer.
- Treat a non-zero exit as "not swept", never as "nothing to do".
- Run `pipeline.js repair`, `resolve`, or `reverify` only when the user asks for it.
- Before `repair`, know that it loses verification dates.
- Before `resolve`, the user must have checked the issue on GitHub.
- Judgement axis table: the header of `bin/sweep-issues/close-batch.sh`.
- Never add `context: fork`: the approval dialog needs the parent conversation.
