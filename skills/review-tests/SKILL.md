---
name: review-tests
description: Codex-primary test coverage review
model: sonnet
context: fork
---

Review test coverage of the source via Codex (up to 2 rounds: fix gaps and re-run).

## Procedure

Read `rules/shell-commands.md` before the first Bash command, or before writing a file.
Follow the `rules/shell-commands.md` Subagent Dispatch Prompts section as if this fork were a dispatched subagent, including its `Command-form deviations` report.

From the linked worktree's CWD, run `node "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/review-tests-driver.js" --at start --session <session-id>`.
Give each call timeout 600000 and follow what it prints until it gives the last line of the report or stops.
Resumed with the argument `fallback-report=<path>`: add `--input <path>` to that first call.
Never set `CTX_CONCERNS_LOG`.

Read before the first judgment (RT-0a):
- `rules/core-principles.md`
- `rules/test.md` — on-demand-only; this Read is mandatory
- `skills/_shared/test-design.md`
- `skills/_shared/test-design/protection-fix-tests.md` — for security / guard / classifier fix targets
- `skills/_shared/test-design/parser-regex-tests.md` — for parser / regex / allowlist targets

RT-1. Judge the gate rows; report `ADVISORY` and `NOTE` rows without counting them.
  - Append rows (RT-1a): a `JUDGE` row is a gap when the file it points to does not support the claim or exception it names.
    - A `missed-append-target` row is the HIGH gap "append candidate existed but a new file was created"; no `dup-group-keep` tag waives it.
    - A candidate in another language than the file's (`language-differs`) is no such gap.
  - Coverage rows (RT-1d): each `uncovered-language` or `unsupported` `HIGH` row of `coverage-*` is a gap, accepted only via the WARNINGS_ACCEPTED exit (`## Rules`).
    - A `no-tests` row is never HIGH.
    - A path whose "do not test these paths" answer was confirmed per `skills/_shared/test-design/append-vs-new.md` is no gap.
  - Review input (RT-2): show the user the printed `SCOPE` and `REASON` in one line (vocabulary: `hooks/workflow-gate/review-scope-delta.js`).
    - When it cannot be assembled, report the WARNINGS_ACCEPTED exit of `## Rules`.

The review run (RT-3) is judged from its exit code and `REVIEW_LOOP_` lines, never from the reviewer body.
- exit 8, exit 9, exit 10, exit 11, exit 12 → HALT per the CLI.
- exit 3 → return the printed `RUN-IN-MAIN` line and no sentinel.
- Only the main conversation, never this fork, may launch `test-reviewer` in the foreground, per the `rules/shell-commands.md` Subagent Dispatch Prompts section.

RT-4. Triage each concern per `skills/_shared/priority-hierarchy.md`.
  - Reject one that contradicts an approved intent.md / outline.md / detail.md decision, including a documented TL3 gap or a deferral to manual verification.
  - Reject one that fails the adoption conditions.
  - Cite the decision or the unmet condition in every reject.
  - A HIGH reject needs the user's answer (`metadata.source=codex-review-loop.high-reject`).
  - Pass a fixed HIGH as fixed, never as a reject.
  - Pass a concern whose text holds `[glossary-drift ` as drift (RT-4a, `skills/_shared/glossary-drift-check.md`), whether or not it is also rejected.
  - Never reject a concern tagged `[upstream-inconsistency …]`; pass it as upstream.
    - Then follow the `context: fork` branch of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md` "Who asks".
RT-5. Return the driver's sentinel line to the main conversation; never run it in the fork.
  - The driver computes the fingerprint (RT-5a); never compute or edit it yourself.
  - The line is COMPLETE when adequate (RT-5b), WARNINGS on any gap or warning (RT-5c).
  - Skip this skill when `WORKFLOW_WRITE_TESTS_NOT_NEEDED` was emitted.
  - When write_code is already complete, the main conversation follows the next-step ACTION after completion; do not re-run /write-code.

## Rules

WARNINGS is BLOCKING: `hooks/workflow-gate/review-tests-checker.js` blocks `/write-code` while `warnings_summary` is recorded.
Invariant: a finished review returns exactly one sentinel line, COMPLETE or WARNINGS, never both; a review that stops or halts returns neither.
A test that matches the prose of a prompt file or doc is a HIGH gap (`rules/test.md` "Static Content of Prompts and Docs").
Scan scope: files changed in the PR diff; exclude pre-existing gaps outside it.
Exit by `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`: it accepts documented gaps and unblocks /write-code, or stops after a write_code reopen (review_tests pending).
- The main conversation runs it, never this fork and never the user; report it that way, never as a `RUN-IN-MAIN` line.
- Name the file of each `HIGH` row to the user before it; an accepted row stays `ADVISORY` this session until its file changes.
- Explain the gaps and the reason to the user in CONV_LANG before it.
- Run `echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: step=review_tests kind=review-tests-warnings <reason>>>"` as a standalone Bash call; the user decides it in the ask dialog it opens.
- Add ` over-limit` after the kind only when review_tests is held at its reentry limit.
  - next-step and a refusal print its exits (`docs/architecture/claude-code/accept-sentinel-gate.md`).
- It also restores an `in_progress` review_tests to `complete` when exit-codes.md "Accepted-warning recovery" admits the evidence.
  - A changed review scope refuses it; re-run `/review-tests`.
Which gaps block COMPLETE: the test-gap item of `skills/_shared/severity.md`.
Never re-derive the session id, worktree, staged files or review scope that the driver resolves.
