---
name: review-tests
description: Codex-primary test coverage review
model: sonnet
context: fork
---

Review test case completeness against source code via Codex (round-continuing under a total of 2 rounds: address gaps and re-run).

## Procedure

Read `rules/shell-commands.md` before the first Bash command, or before writing a file (this `context: fork` run may lack it).
Follow the `rules/shell-commands.md` Subagent Dispatch Prompts section as if this fork were a dispatched subagent, including its `Command-form deviations` report.

RT-0. Run `node "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/gate.js"` from the linked worktree's CWD (Bash, one standalone command with timeout 600000) and follow its ACTION and NEXT_HINT; its `WORKTREE` (empty = CWD fallback) and `SESSION` lines feed the later steps.
  - Count its `HIGH_COUNT` directly in RT-5c and never feed the `HIGH` rows into the RT-3 codex input; any of them makes RT-5 emit WARNINGS whatever the codex exit code.
  - To accept a `HIGH` row, the exit is `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` (`## Rules`); name the file to the user before the sentinel.
  - Judge each `JUDGE` row by its pointer file; feed a row it makes a gap into RT-3's review input and count it in RT-5c. Report `ADVISORY` and `NOTE` rows; never count them.
  - On `ACTION=ask_user`, ask per the unsupported-language stop of append-vs-new.md before judging any row.
RT-0a. Read:
   - `rules/core-principles.md`
   - `rules/test.md` — on-demand-only; never auto-injected, so this Read is mandatory
   - `skills/_shared/test-design.md`
   - `skills/_shared/test-design/protection-fix-tests.md` — additionally, for security / guard / classifier fix targets
   - `skills/_shared/test-design/parser-regex-tests.md` — additionally, for parser / regex / allowlist targets
RT-1. Identify staged test file(s) and source file(s):
  - Run `bash "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/select-staged-files.sh"` (Bash, single standalone command); its stdout is `STAGED`.
  - If exit 3 (linked worktree unresolvable): do NOT fall back to cwd;
    present "Could not identify the linked worktree. Re-run `/review-tests` from the linked worktree, or specify the test and source files manually."
    and ask the user for the files via `AskUserQuestion` (`metadata.source=review-tests.manual-files`).
  - If exit 4 (`bin/resolve-session-id` faulted): HALT, surface the script's stderr, and do NOT ask for a manual file.
  - Select test file(s) and source file(s) from `$STAGED` or from the user's manual input.
RT-1a. A gate `missed-append-target` row (a same-language candidate in the `viable` column) is a HIGH gap "append candidate existed but a new file was created", unless the candidate's language differs from the file's (its `language-differs` JUDGE row); no `dup-group-keep` tag waives it.
RT-1d. The gate's `coverage-*` rows are `--branch` rows of `bin/test-language-coverage`: each `uncovered-language` or `unsupported` row is a HIGH gap, accepted only via the WARNINGS_ACCEPTED exit (`## Rules`); a `no-tests` row is never HIGH here (the write_tests gate owns uncovered code), nor is a path whose "do not test these paths" answer was confirmed per append-vs-new.md — take such a path out of `HIGH_COUNT`.
RT-2. Select the review scope and assemble the review input: run `node "$AGENTS_MAIN_ROOT/bin/assemble-test-review-input.js" --session <CC session id> --worktree <WORKTREE-or-empty> --output <PLANS_DIR>/<session-id>-test-review.md` as one standalone command with timeout 600000 (it writes the `## Review targets` / `## Deleted tests` sections; `<PLANS_DIR>`: `skills/_shared/resolve-plans-dir.md`). Non-zero exit → surface its stderr and take the stop below.
  Show the user `SCOPE` and `REASON` in one line (REASON vocabulary: `hooks/workflow-gate/review-scope-delta.js`).
  Stopping before RT-3 (any assemble exit 20–23; on exit 22 first stage the listed test paths and re-run RT-2): HALT without a sentinel and report the WARNINGS_ACCEPTED exit of `## Rules` (RT-2 recorded the evidence).
RT-3. Invoke `"$AGENTS_MAIN_ROOT/skills/review-tests/scripts/run-codex-review-loop.sh"` (Bash), exporting `AGENTS_MAIN_ROOT`, `SESSION_ID` (plan-artifact prefix), `PLANS_DIR`; never set `CTX_CONCERNS_LOG`.
- After each wrapper run, run `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format test-review --stage review-tests --exit <rc> --control-dir <CONTROL_DIR>` (`<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`) and follow its ACTION and NEXT_HINT.
- `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` also restores an `in_progress` review_tests to `complete` when exit-codes.md "Accepted-warning recovery" admits the evidence; a changed review scope refuses it — re-run `/review-tests`.
- exit 8 (review scope unchanged) and exit 9 → HALT per the CLI.
- exit 10 (empty scan scope) → HALT without a sentinel per the CLI.
- exit 3 → the CLI's four fallback steps: `run-fallback-review.sh`, launch `test-reviewer` in the foreground as a subagent — never with `run_in_background`, its prompt carrying the `rules/shell-commands.md` Subagent Dispatch Prompts line, output to `<PLANS_DIR>/<session-id>-test-review-fallback-raw.md`; an `INPUT_ERROR` report → HALT.
RT-4. Triage the concerns against `skills/_shared/priority-hierarchy.md`: a concern that contradicts an approved intent.md / outline.md / detail.md decision — including a documented TL3 gap or a deferral to manual verification — is rejected, not a gap. State each rejection and the decision it rests on, and exclude it from the RT-5c warnings count. Skip on exit 0 (no concerns).
For each rejected concern, record the verdict durably so it does not re-surface next round: `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format test-review --id C<N> --reason "<cited decision>"` (#2185). A HIGH reject exits 4 without the user's grant: ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`), emit `WORKFLOW_HIGH_REJECT_ACCEPTED` on approval; a fixed HIGH uses `bin/concern-ledger-confirm-fixed`, never reject (#3229).
RT-4a. Per `skills/_shared/glossary-drift-check.md`: count a concern whose text holds `[glossary-drift ` as a gap whatever `concern-ledger reject` returns, and run its `--record` with `--step review_tests`.
- Never reject a concern tagged `[upstream-inconsistency …]`; follow the fork branch of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md` (stop without the sentinel, return the three items of its fork section under `## Upstream inconsistency`, with only the `ask` rows of `list`); for the `auto-a` rows and after A / D, the main conversation revises and re-stages the test files, then re-runs `/review-tests`.
- On a round 2+ re-run that falls back to `test-reviewer`, the `--brief` output carries the previous round's findings verbatim; it only confirms whether each is fixed.
RT-5. Return the workflow sentinel to the main conversation — never echo it in the fork:
RT-5a. Run `node "$AGENTS_MAIN_ROOT/bin/compute-review-scope-fingerprint.js" "<WORKTREE-or-empty>"` (one standalone Bash command; `<WORKTREE-or-empty>` = the gate's `WORKTREE`); its stdout is `FINGERPRINT`. Non-zero exit → HALT, surface its stderr, emit no sentinel.
- RT-5b. (adequate) end the final report with this last line, `${FINGERPRINT}` replaced by its value: `RUN-IN-MAIN (one standalone Bash call, then next-step): echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${FINGERPRINT}>>"`
- RT-5c. (gaps/warnings — judged from the exit code and the final `REVIEW_LOOP_VERDICT:` line, never from the reviewer body) end the final report with this last line, `${FINGERPRINT}` replaced by its value: `RUN-IN-MAIN (one standalone Bash call, then next-step): echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint=${FINGERPRINT} warnings=N — blocking: /write-code stays blocked until the gaps are addressed and /review-tests is re-run>>"`
- RT-5d. Skip when `WORKFLOW_WRITE_TESTS_NOT_NEEDED` was emitted (propagated skip).

RT-6. Record the returned sentinel line as `--class E --step review_tests --key review-tests:sentinel`, per `skills/_shared/handoff-record.md`.
  When write_code is already complete (second review), run next-step after completion and follow its ACTION; do not re-run /write-code.

## Rules

WARNINGS is BLOCKING: `hooks/workflow-gate/review-tests-checker.js` blocks `/write-code` while `warnings_summary` is recorded.
Invariant: RT-5 returns exactly one RUN-IN-MAIN line, COMPLETE on pass or WARNINGS on any gap or warning; never both, never zero (except exit 4, 7, 8, 10, round-cap exit 2 and a stop before RT-3 — each HALTs with neither sentinel).
A test that matches the prose of a prompt file or doc is a HIGH gap (`rules/test.md` "Static Content of Prompts and Docs").
Scan scope: files changed in the current PR diff (soft scope); exclude pre-existing gaps outside it.
Exit by `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`, wherever this skill or its scripts name it: it accepts documented gaps and unblocks /write-code, or stops after a write_code reopen (review_tests pending); the main conversation runs it (never this fork, never the user); report it that way, never as a `RUN-IN-MAIN` line.
Explain the gaps and the reason to the user in CONV_LANG, then run `echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: step=review_tests kind=review-tests-warnings <reason>>>"` as a standalone Bash call; the user decides it in the ask dialog it opens.
Add ` over-limit` after the kind only when review_tests is at its reentry limit; the refusal message names the form (`docs/architecture/claude-code/accept-sentinel-gate.md`).
Which gaps block COMPLETE: the test-gap item of `skills/_shared/severity.md`.
Never re-derive what `scripts/gate.js` (session id, worktree), `scripts/select-staged-files.sh` (staged files) and `bin/select-review-scope.js` (review scope) resolve.
