---
name: review-tests
description: Codex-primary test coverage review
model: sonnet
context: fork
---

Review test case completeness against source code via Codex (round-continuing under a total of 2 rounds: address gaps and re-run).

## Procedure

Note: the Stop-guard silence during dispatch is automatic (PostToolUse marks the step `in_progress`). Do not emit `NEXT_STEP_PAUSE`.

Read `rules/shell-commands.md` before the first Bash command, or before writing a file — defensive measure: RT-2's incident showed the rule content was not effectively available at Bash-issuance time in this `context: fork` execution.
Follow the `rules/shell-commands.md` Subagent Dispatch Prompts section as if this fork were a dispatched subagent, including its `Command-form deviations` report.

RT-0. Resolve the session-bound linked worktree path in two separate standalone Bash commands — never combined with variable-capture syntax on the Bash tool's own command line, per `rules/shell-commands.md`.
  RT-0 session-id call: run `bash "$AGENTS_MAIN_ROOT/bin/resolve-session-id"`; its stdout is the CC session id.
  RT-0 session-id call exit 2 (stdout empty, stderr `session id unresolvable`): omit `--session` and run the worktree-path call anyway.
  RT-0 session-id call any other non-zero exit (3 = resolver fault, 127 = node absent): HALT and surface its stderr; do not run the worktree-path call — rc 3 is a fault, not "no session".
  RT-0 worktree-path call: run `bash "$AGENTS_MAIN_ROOT/bin/resolve-worktree-path" --session <value from the session-id call>`; its stdout is `WORKTREE` for later steps.
  RT-0 worktree-path call exit 2 (malformed `--session` value — a transcription error): HALT; never fall through to a different session.
  If the worktree-path call's stdout is empty after an omitted `--session`, RT-0 skips: the review target cannot be identified.
  If `WORKTREE == "NOSTATE"`, treat `WORKTREE` as empty — the internal scripts handle the CWD-fallback path for that case.
  Pass each script path to `bash` as its argument, keeping `bash` itself in execution position — a bare quoted path there is a shell variable in execution position, the shape the permission engine's allow rules never match.
  Pass it no arguments other than `--session <value>`.
  Use no environment-variable prefix on either invocation.
  Use no command chaining: no `&&`, no `;` and no `|` on those command lines — per `rules/shell-commands.md`.
  Inspect an exit code, if needed, in a separate, subsequent command.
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
RT-1a. Check each newly added test file for a missed append target:
  - Run `bash "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/select-staged-files.sh" --added-only` (Bash, single standalone command); its stdout is `ADDED`. Exit 3 / exit 4 are handled exactly as in RT-1.
  - Collect every `ADDED` entry under `tests/` and pass them all to one call of `bash "$AGENTS_MAIN_ROOT/bin/find-tests-for-source.sh" --with-language --with-time --test-file <path> --root <WORKTREE>`, repeating `--test-file` per entry (Bash, standalone command with timeout 600000; split rule, language and time columns in `skills/_shared/test-design/append-vs-new.md`; omit `--root` when `WORKTREE` is empty). On exit 4 or a tool timeout, HALT and surface the stderr. A row whose reason starts with `unsupported-language:` stops RT-1a: ask per append-vs-new.md before judging it. The helper itself returns `skipped`/`not-top-level` for nested part files — do not pre-filter by eye.
  - The gap predicate is the row's `viable` column alone, never the `verdict` column: a non-`-` `viable` column (an append target under the HARD limits existed for this file's `# Tests:` set) is a HIGH gap "append candidate existed but a new file was created", unless the candidate's language differs from the file's (append-vs-new.md); no `dup-group-keep:<reason>` value waives it, the same row disproves the tag, and the only escape is the WARNINGS_ACCEPTED exit (`## Rules`).
  - Validate the tag's claim, not its presence: the row corroborates `dup-group-keep:time-hard-limit` only if `excluded` is non-`-` and `reason` is `time-hard-limit`; size never justifies a new file (it is `split-then-append`). A tag on a row with `excluded` = `-` (`reason=no-candidate` — no append candidate ever existed) is an unvalidated opt-out: report it as a HIGH gap, like a missed append target.
  - An append target whose time-column tier is `?` (no usable ledger samples) is unverifiable for time: report it as unverifiable, never count it as a gap; feed the other gaps into RT-3's review input and count them in RT-5c.
RT-1b. Check new test files for missing case markers (deterministic gate, no codex review needed): for each file in ADDED that lives under `tests/`, run `bash "$AGENTS_MAIN_ROOT/bin/check-case-markers.sh" <file>` (Bash, one standalone command per file).
  - Any `HIGH:` output line is a HIGH gap "multi-path `Tests:` header with missing or malformed case markers" (notation: the language's registry `notationDoc`).
  - These gaps are deterministic — do not feed them into RT-3 codex input; count them directly in RT-5c, and if any exist, RT-5 must emit WARNINGS regardless of codex exit code.
RT-1c. Check the staged test files for heavy tests (deterministic gate, no codex review needed): run `bash "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/check-heavy-tests.sh" --root <WORKTREE>` (Bash, one standalone command; omit `--root` when `WORKTREE` is empty; output format in the script's usage).
  - Each `HEAVY: … tier=HARD` line is a HIGH gap "heavy test over the time HARD limit", never fed into RT-3 codex input: count it directly in RT-5c — unless the line says `shrinks=yes` (the change removes more lines than it adds), when the HARD line is advisory only.
  - Each `tier=WARN` line is advisory only: report it, never count it; report a `HEAVY-SKIP:` line as-is.
  - To accept a HARD gap, the exit is `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` (`## Rules`); name the file to the user before the dialog.
RT-1d. Run `node "$AGENTS_MAIN_ROOT/bin/test-language-coverage" --branch` (Bash, one standalone command from the linked worktree's CWD): each `uncovered-language` or `unsupported` row is a HIGH gap counted directly in RT-5c, accepted only via the WARNINGS_ACCEPTED exit (`## Rules`); a `no-tests` row is never HIGH here (the write_tests gate owns uncovered code), nor is a path whose "do not test these paths" answer was confirmed per append-vs-new.md.
RT-2. Select the review scope and assemble the review input: run `node "$AGENTS_MAIN_ROOT/bin/assemble-test-review-input.js" --session <CC session id> --worktree <WORKTREE-or-empty> --output <PLANS_DIR>/<session-id>-test-review.md` as one standalone command with timeout 600000 (it runs `bin/select-review-scope.js` and writes the `## Review targets` / `## Deleted tests` / `## Test inventory` sections of `skills/_shared/test-review-input-contract.md`); resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`. Non-zero exit → surface its stderr and take the stop below.
  Show the user `SCOPE` and `REASON` in one line (REASON vocabulary: `hooks/workflow-gate/review-scope-delta.js`).
  Stopping before RT-3 (any assemble exit 20–23; on exit 22 first stage the listed test paths and re-run RT-2): HALT without a sentinel and report the WARNINGS_ACCEPTED exit of `## Rules` (RT-2 recorded the evidence).
RT-3. Invoke `"$AGENTS_MAIN_ROOT/skills/review-tests/scripts/run-codex-review-loop.sh"` (Bash), exporting `AGENTS_MAIN_ROOT`, `SESSION_ID` (plan-artifact prefix), `PLANS_DIR`. The wrapper auto-adds `--context test-design.md`. `CTX_CONCERNS_LOG` is auto-generated by the wrapper from the ledger (`concern-ledger render-concerns-log`, format `test-review`) and auto-exported when non-empty — do not set it manually (#2185). Exit-code handling (SSOT: `skills/_shared/codex-review-loop.md`; round-continuing under a total of 2 rounds):
- exit 0 APPROVED → RT-5 COMPLETE; a `REVIEW_LOOP_NOTE: downgraded-medium=<N>` line is information only, never a WARNINGS ground.
- exit 1 NEEDS_REVISION → save stdout to `<PLANS_DIR>/<session-id>-test-review-codex-round-<N>-raw.md` (`<N>` from `<CONTROL_DIR>/test-review-round-number.txt`, `<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`); present gaps; suggest specific test cases → RT-5 WARNINGS. WARNINGS is blocking: address the gaps, re-stage tests, and re-run `/review-tests` — the round counter survives, so the re-run is counted as the next round.
- exit 2 ESCALATE → run `review-loop-summarize-concerns --budget-remaining 0`; present summary → RT-5 WARNINGS.
- exit 6 HIGH_UNRESOLVED → save stdout to `<PLANS_DIR>/<session-id>-test-review-codex-round-<N>-raw.md` (`<N>` from `<CONTROL_DIR>/test-review-last-round.txt`); run `review-loop-summarize-concerns --budget-remaining 0`; present unresolved HIGH concerns → RT-5 WARNINGS (do not emit `WORKFLOW_REVIEW_TESTS_COMPLETE`). Re-run only after accepting per exit-codes.md "Escalation by format".
- Exits 2 and 6 are terminal: after RT-5 WARNINGS, do NOT re-invoke write-tests or re-run `/review-tests` — either the user accepts the remaining gaps (WARNINGS_ACCEPTED exit, `## Rules`) or they are addressed in a new session.
- `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` also restores an `in_progress` review_tests to `complete` when exit-codes.md "Accepted-warning recovery" admits the evidence; a changed review scope refuses it — re-run `/review-tests`.
- exit 8 (review scope unchanged) → HALT; report the `WARNINGS_ACCEPTED` exit of `## Rules` when exit-codes.md "Accepted-warning recovery" admits the evidence.
- exit 9 → HALT; accept per exit-codes.md "Escalation by format" (the sentinel, run per `## Rules` = write-code unblock + guard clear + in_progress terminal record restored to complete; `bin/accept-exit6-residual` = guard clear only), then re-run.
- exit 10 (empty scan scope: no changed file to review) → HALT without a sentinel; tell the user there is no change to review and report the `WARNINGS_ACCEPTED` exit of `## Rules`.
- exit 3 → CC fallback via `test-reviewer` subagent (`model:` = the `model=` line of `node "$AGENTS_MAIN_ROOT/bin/resolve-role-model" --role reviewer`), four standalone Bash/Write steps under the same exports:
  1. Run `bash "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/run-fallback-review.sh" --brief`; its stdout (`FALLBACK_ROUND`, the prior findings and the `APPROVED_PLAN` lines) is the brief. 2. Silently launch `test-reviewer` in the foreground — never with `run_in_background` — and wait for its verdict before step 3, passing the brief verbatim; its dispatch prompt says: Read and follow `rules/shell-commands.md` before the first Bash command, and carries the canonical line of its Subagent Dispatch Prompts section and the `BOUNDARY_VERSION:` echo line of `skills/_shared/codex-review-loop.md`.
  3. Write its output via the Write tool to `<PLANS_DIR>/<session-id>-test-review-fallback-raw.md`. 4. Run `bash "$AGENTS_MAIN_ROOT/skills/review-tests/scripts/run-fallback-review.sh" <that file>` and handle its exit code by this table (an `INPUT_ERROR <path>` report → exit 4, HALT, no sentinel).
- exit 4 → HALT with blocking error; surface wrapper stderr; do NOT launch fallback; do NOT emit sentinel.
- exit 7 FINALIZE_FAILED → `<CONTROL_DIR>/test-review-unresolved-concerns.json` could not be written; HALT, surface the `## Concern Ledger: FINALIZE-FAILED` line, launch no fallback, emit no sentinel. After an ESCALATE, confirm the artifact with `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" check-finalized --plans-dir <PLANS_DIR> --session-id <session-id> --format test-review` before RT-5.
RT-4. Triage the concerns against `skills/_shared/priority-hierarchy.md` before emitting the sentinel: a concern that contradicts an approved intent.md / outline.md / detail.md decision — including a documented TL3 gap or a deferral to manual verification — is rejected, not a gap. State each rejection and the decision it rests on, and exclude it from the RT-5c warnings count. Skip on exit 0 (no concerns).
For each rejected concern, record the verdict durably so it does not re-surface next round: `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format test-review --id C<N> --reason "<cited decision>"` (#2185). A HIGH reject exits 4 without the user's grant: ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`), emit `WORKFLOW_HIGH_REJECT_ACCEPTED` on approval; a fixed HIGH uses `bin/concern-ledger-confirm-fixed`, never reject (#3229).
RT-4a. Per `skills/_shared/glossary-drift-check.md`: count a concern whose text holds `[glossary-drift ` as a gap whatever `concern-ledger reject` returns, and run its `--record` with `--step review_tests`.
- Never reject a concern tagged `[upstream-inconsistency …]`; follow the fork branch of [`skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`](../_shared/codex-review-loop/upstream-inconsistency-pause.md) (stop without the sentinel, return the three items of its fork section under `## Upstream inconsistency`, with only the `ask` rows of `list`); for the `auto-a` rows and after A / D, the main conversation revises and re-stages the test files, then re-runs `/review-tests`.
- On a round 2+ re-run that falls back to `test-reviewer`, the `--brief` output carries the previous round's findings verbatim; it only confirms whether each is fixed.
RT-5. Return the workflow sentinel to the main conversation — never echo it in the fork:
RT-5a. Run `node "$AGENTS_MAIN_ROOT/bin/compute-review-scope-fingerprint.js" "<WORKTREE-or-empty>"` (Bash, single standalone command, `<WORKTREE-or-empty>` substituted with RT-0's resolved value); its stdout is `FINGERPRINT`. Non-zero exit → HALT, surface its stderr, emit no sentinel.
- RT-5b. (adequate) end the final report with this last line, `${FINGERPRINT}` replaced by its value: `RUN-IN-MAIN (one standalone Bash call, then next-step): echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${FINGERPRINT}>>"`
- RT-5c. (gaps/warnings — judged from the exit code and the final `REVIEW_LOOP_VERDICT:` line, never from the reviewer body) end the final report with this last line, `${FINGERPRINT}` replaced by its value: `RUN-IN-MAIN (one standalone Bash call, then next-step): echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint=${FINGERPRINT} warnings=N — blocking: /write-code stays blocked until the gaps are addressed and /review-tests is re-run>>"`
- RT-5d. Skip when `WORKFLOW_WRITE_TESTS_NOT_NEEDED` was emitted (propagated skip).

RT-6. Record the returned sentinel line as `--class E --step review_tests --key review-tests:sentinel`, per `skills/_shared/handoff-record.md`.
  When write_code is already complete (second review), run next-step after completion and follow its ACTION; do not re-run /write-code.

## Rules

The Test Case Categories checklist (`skills/_shared/test-design.md`) and the append-vs-new criteria (`skills/_shared/test-design/append-vs-new.md`) live there — do not restate them here.
WARNINGS is BLOCKING: `hooks/workflow-gate/review-tests-checker.js` blocks `/write-code` while `warnings_summary` is recorded.
Invariant: RT-5 returns exactly one RUN-IN-MAIN line, COMPLETE on pass or WARNINGS on any gap or warning; never both, never zero (except exit 4, exit 7, exit 8, exit 10 and a stop before RT-3 — each HALTs with neither sentinel).
Scan scope is limited to files changed in the current PR diff (soft scope). Pre-existing gaps outside the PR diff are excluded.
Exit by `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`, wherever this skill or its scripts name it: it accepts documented gaps and unblocks /write-code, or stops after a write_code reopen (review_tests pending); the main conversation runs it (never this fork, never the user); report it that way, never as a `RUN-IN-MAIN` line.
The user decides it through AskUserQuestion: run `node "$AGENTS_MAIN_ROOT/bin/accept-approval-dialog" --session <sid> --step review_tests --accept review-tests-warnings` and show its QUESTION and options with `metadata.source=workflow.accept-approval~v1;…`, the printed `DIALOG_SOURCE` verbatim.
On approval, read the seq with the same command plus `--latest`, then run `echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: answer=<seq>>>"` via Bash; a free-text reason is refused.
Which gaps block COMPLETE: the test-gap item of `skills/_shared/severity.md`.
Session-id resolution is delegated to `bin/resolve-session-id` and its value passed on as `--session`; worktree resolution is delegated to `bin/resolve-worktree-path` (SSOT: `hooks/workflow-state/resolve-worktree-path.js`); staged file selection is delegated to `scripts/select-staged-files.sh` — do not re-implement inside the skill.
Review-scope selection (full vs delta, REVIEW/DELETED/INVENTORY) is delegated to `bin/select-review-scope.js` — do not re-derive it.
