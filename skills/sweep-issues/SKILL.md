---
name: sweep-issues
description: Surveys open GitHub issues for finished, obsolete, duplicate, partly done, or outdated ones, stores the candidates, and closes or edits only what the user approves.
user-invocable: true
model: sonnet
---

Sweeps the open-issue backlog in three steps: survey, approval, execution. Nothing on GitHub changes before the user approves it.

- tier 1 — meta parents whose sub-issues are all closed.
- tier 2 — issues whose referenced repository paths are all gone; listed, and handed to the semantic sweep as suspicious.
- semantic sweep — subagents read the oldest-verified issues against the current code.

User options: `--light` (no semantic sweep), `--survey-only` (store the candidates, ask nothing), `--dry-run` (store and write nothing), `--deep-count N`. The rest: `bin/sweep-issues.sh --help`.

## Procedure

Read `rules/github-issues.md` before SI-1 — on-demand-only, never auto-injected; it owns the close paths, the `status:migrated` / `status:cancelled` labels, and meta-parent handling.

SI-1. Run `bash "$AGENTS_MAIN_ROOT/bin/sweep-issues.sh"` forwarding the user's flags verbatim.
SI-2. Print the stdout of this and every later command verbatim, then follow its `ACTION=` line: `dispatch` → SI-3, `ask` → SI-4, `execute` → SI-5, `done` → SI-6.
SI-3. Launch one `sweep-issues-auditor` subagent per `DISPATCH=<k>` line, in parallel; each prompt is a JSON object with `batch_file` (the first path of that line), `agents_main_root` (absolute path), and `dispatch_directive` (the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section).
   Once all have ended, failed ones included, run the `NEXT=` command and return to SI-2.
SI-4. Ask with `AskUserQuestion` (`metadata.source=sweep-issues.apply-candidates`): one question per `QUESTION:` line, at most 4 per call, showing its issue numbers, with the options approve all / approve some (type the numbers) / decline.
   Run the `NEXT=` command once per answer, adding `--category <C> --answer all|some|decline`, plus `--numbers "<the user's numbers>"` for `some`; follow the `ACTION=` line of the last one only.
   When the user picked "approve some" without numbers, ask for them in the conversation before running that command.
   When the user dismisses the dialog, stop and report that the unanswered candidates stay `pending`.
SI-5. Run `echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED: sweep-issues approved candidates>>"`, then the `COMMAND=` command, then, even when it failed, `echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: sweep-issues approved candidates done>>"`.
SI-6. Report the `REASON=` or the final `SUMMARY:` line, and every `PARTIAL:`, `WRITE-FAILED:`, and `NOTE:` line verbatim.

## Rules

- Run `NEXT=` and `COMMAND=` exactly as printed; the CLI owns every branch, path, and option in them.
- Never answer a question for the user, and never turn an unclear answer into an approval.
- Never re-ask a category the CLI reported as `DECIDE-REJECTED`; report it, and its candidates stay for the next run.
- Pass `--survey-only` when no user is present to answer; a later `--light` run asks about the stored candidates.
- Treat a non-zero exit as "not swept", never as "nothing to do". When the command of SI-3 exits 1, run it once more; the survey stays open until it succeeds.
- Run `pipeline.js repair`, `resolve`, or `reverify` only when the user asks for it: `repair` loses verification dates, and `resolve` needs the user to have checked the issue on GitHub.
- `--repo` must name the working tree's own repository; pass `--repo-root DIR` when sweeping a repository checked out elsewhere, or the run aborts.
- Close and edit only through `COMMAND=`. Never call `gh issue close` or `gh issue edit` directly.
- The judgement axis table's SSOT is the header of `bin/sweep-issues/close-batch.sh`; it is not restated here.
- After a run that closed several children of one parent, recommend `/issue-reconcile`: `parent-body-update.sh` can lose an update between concurrent closes.
- This skill sets no `context: fork`, unlike its sweep siblings, because its approval dialog needs the parent conversation.
