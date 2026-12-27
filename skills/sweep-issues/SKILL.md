---
name: sweep-issues
description: Surveys open GitHub issues for finished, obsolete, duplicate, partly done, or outdated ones, stores the candidates, and closes or edits only what the user approves.
user-invocable: true
model: sonnet
---

User flags (the rest: `--help` of the SI-1 script):

- `--light`: no semantic sweep; ask about the stored candidates.
- `--survey-only`: store the candidates, ask nothing.
- `--dry-run`: store and write nothing.
- `--deep-count N`: issues to verify in depth.

## Procedure

Read `rules/github-issues.md` before SI-1.

SI-1. Run `bash "$AGENTS_MAIN_ROOT/bin/sweep-issues.sh"` with the user's flags verbatim.
SI-2. Print the stdout of this and every later command verbatim, then follow its `ACTION=` line: `dispatch` → SI-3, `ask` → SI-4, `execute` → SI-5, `done` → SI-6.
SI-3. Launch one `sweep-issues-auditor` per `DISPATCH=<k>` line, in parallel, each with a JSON object as its prompt:
   - `batch_file`: the first path of that line.
   - `agents_main_root`: the absolute path of `$AGENTS_MAIN_ROOT`.
   - `dispatch_directive`: the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
   - Once all have ended, failed ones included, run the `NEXT=` command, once more if it exits 1, and return to SI-2.
SI-4. Ask with `AskUserQuestion` (`metadata.source=sweep-issues.apply-candidates`), at most 4 questions per call:
   - Ask one question per `QUESTION:` line, showing its issue numbers.
   - Offer approve all / approve some (type the numbers) / decline.
   - On "approve some" without numbers, ask for them in the conversation before running `NEXT=`.
   - Run the `NEXT=` command once per answer, adding `--category <C> --answer all|some|decline`.
   - For `some`, also add `--numbers "<the user's numbers>"`.
   - Follow the `ACTION=` line of the last run only.
   - When the user dismisses the dialog, stop and report that the unanswered candidates stay `pending`.
SI-5. Run in order, the last one even when `COMMAND=` failed:
   - `echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED: sweep-issues approved candidates>>"`
   - the `COMMAND=` command
   - `echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: sweep-issues approved candidates done>>"`
SI-6. Report the `REASON=` or final `SUMMARY:` line, and every `PARTIAL:`, `WRITE-FAILED:`, and `NOTE:` line, verbatim.

## Rules

- Change nothing on GitHub before the user approves it.
- Close and edit only through `COMMAND=`, never with `gh issue close` or `gh issue edit`.
- Run `NEXT=` and `COMMAND=` exactly as printed, plus only the flags SI-4 adds.
- Never answer a question for the user, and never turn an unclear answer into an approval.
- Never re-ask a category reported as `DECIDE-REJECTED`; report it and that its candidates stay for the next run.
- Pass `--survey-only` when no user is present to answer.
- Treat a non-zero exit as "not swept", never as "nothing to do".
- Run `pipeline.js repair`, `resolve`, or `reverify` only when the user asks for it.
- Before `repair`, know that it loses verification dates.
- Before `resolve`, the user must have checked the issue on GitHub.
- Judgement axis table: the header of `bin/sweep-issues/close-batch.sh`.
- After a run that closed several children of one parent, recommend `/issue-reconcile`.
- Never add `context: fork`: the approval dialog needs the parent conversation.
