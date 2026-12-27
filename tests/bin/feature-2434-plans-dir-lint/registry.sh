#!/usr/bin/env bash
# Tests: hooks/lib/plans-artifact-registry.js
# Tags: scope:issue-specific, TL2, plans-dir-lint, feature-2434, feature-2478, plans-dir, control-dir, registry, classification, table-driven, pwsh-not-required
# Part file of tests/bin/feature-2434-plans-dir-lint.sh (sourced; uses its row /
# run_rows, check and SID_* fixtures). The registry's classification: the
# inventory table, sid shapes, unregistered/no-sid, ambiguity and the kind sets.

case_begin "inventory-table-verdicts" "hooks/lib/plans-artifact-registry.js"
# Every inventory row, under a UUID sid. The verdict is the whole contract:
# control rows move, artifact rows stay, and nothing in the table is ambiguous.
while IFS='| ' read -r name want; do
    case "$name" in ''|\#*) continue ;; esac
    row "inventory: $name is $want" "$want" classify "$SID_UUID-$name"
done <<'TABLE'
# control — review loop state
detail-plan-round-number.txt                        | control
outline-plan-last-round.txt                         | control
test-review-terminal.txt                            | control
test-review-continuing.txt                          | control
security-code-unresolved-concerns.json              | control
review-security-shared-concern-ledger.txt           | control
security-plan-concern-ledger-cycle3.txt             | control
detail-plan-concern-ledger-cap-snapshot.txt         | control
outline-plan-concern-carrier.md                     | control
security-code-round-2-delta-codex.txt               | control
# control — sole-writer CLIs
security-code-exit6-accepted.txt                    | control
review-plan-security-exit6-accepted.txt             | control
review-tests-exit6-accepted.txt                     | control
outline-risk-signal.txt                             | control
detail-risk-signal.txt                              | control
worker-commit-push.json                             | control
worker-x-1.json                                     | control
worker-commit-push.dispatched                       | control
# control — context, signals, close family, supervisor, init, clarify
codex-context.md                                    | control
codex-context.detail-plan.built                     | control
plan.jsonl                                          | control
changed-files.txt                                   | control
complexity-signals.txt                              | control
detail-signals.txt                                  | control
write-tests-signals.txt                             | control
write-code-signals.txt                              | control
finalize-state-1.json                               | control
finalize-binding-1.json                             | control
issue-close-outcome.json                            | control
session-close-gate.json                             | control
final-report-env.json                               | control
supervisor-state.json                               | control
wi-checkpoint.json                                  | control
risk-signal.json                                    | control
wt-cleanup-active                                   | control
workflow-init-aborted-pathA-multiN-label-failure.md | control
companion-precheck.json                             | control
pm-destination.json                                 | control
intent-scan-block.txt                               | control
guard-attempt.tmp                                   | control
# artifacts — stay in PLANS_DIR
intent.md                                           | artifact
outline.md                                          | artifact
detail.md                                           | artifact
context.md                                          | artifact
survey-code.md                                      | artifact
survey-history.md                                   | artifact
issue-prefill.md                                    | artifact
test-review.md                                      | artifact
test-review-fallback-raw.md                         | artifact
outline-fallback-raw.md                             | artifact
detail-fallback-raw.md                              | artifact
security-plan-fallback-raw.md                       | artifact
concerns-log.md                                    | artifact
codex-round-2-raw.md                                | artifact
complexity-judge-raw.txt                            | artifact
detail-judge-raw.txt                                | artifact
write-tests-judge-raw.txt                           | artifact
write-code-judge-raw.txt                            | artifact
write-code-files.txt                                | artifact
worker-commit-push.draft.json                       | artifact
worker-x-1.draft.json                               | artifact
issue-create-dispatch.txt                           | artifact
issue-create-survey.json                            | artifact
issue-create-confirm.log                            | artifact
sweep-issues-survivors.tsv                          | artifact
sweep-issues-decisions.tsv                          | artifact
refactor-prompts-scan.json                          | artifact
note-topic.md                                       | artifact
note-topic.json                                     | artifact
user-requested-topic.md                             | artifact
sweep-plans-approved-sessions.txt                   | artifact
jev-0123456789abcdef-answer.txt                     | artifact
TABLE
run_rows
case_end

case_begin "sid-shapes-parse-alike" "hooks/lib/plans-artifact-registry.js"
# The kind is parsed from the remainder, never carved from the sid's shape, so
# a sid holding dashes of its own must still come back whole.
for SID in "$SID_UUID" "$SID_DATE" "$SID_DERIVED" "$SID_TEST"; do
    row "sid shape $SID: the round-number control file parses to its sid" \
        "sid=$SID kind=set" parse "$SID-detail-plan-round-number.txt"
    row "sid shape $SID: the detail artifact parses to its sid" \
        "sid=$SID kind=set" parse "$SID-detail.md"
    row "sid shape $SID: round-number classifies as control" \
        "control" classify "$SID-detail-plan-round-number.txt"
    row "sid shape $SID: detail.md classifies as artifact" \
        "artifact" classify "$SID-detail.md"
done
# The derived sid's files are its own: '<uuid>' cut leaves 'b1-...', which is
# no kind, so the only candidate is the full '<uuid>-b1'.
row "a derived sid's control file is not mistaken for its parent's" \
    "sid=$SID_DERIVED kind=set" parse "$SID_DERIVED-test-review-round-number.txt"
run_rows
case_end

case_begin "unregistered-and-no-sid" "hooks/lib/plans-artifact-registry.js"
# A name matching no kind is a session's file when a session provably exists
# under that prefix (its context / intent in PLANS, or its state json in WF).
: > "$WORKFLOW_PLANS_DIR/$SID_UUID-context.md"
row "an unknown name under a sid with a context.md is unregistered" \
    "unregistered" classify "$SID_UUID-foo.md"
# #2558: worker logs left PLANS_DIR, so the session-close log is no longer a kind.
row "a sid-prefixed session-close worker log is unregistered (#2558)" \
    "unregistered" classify "$SID_UUID-session-close-worker.log"
row "a sid-prefixed stamped finalize worker log is unregistered (#2558)" \
    "unregistered" classify "$SID_UUID-finalize-worker-2026-09-28T01-02-03-456Z.log"
run_rows
: > "$WORKFLOW_STATE_DIR/$SID_DATE.json"
row "an unknown name under a sid with a workflow state json is unregistered" \
    "unregistered" classify "$SID_DATE-scratch.txt"
row "a worker stamp log with no session behind any prefix is no-sid" \
    "no-sid" classify "2026-09-28T01-02-03-456Z-commit-push.log"
# The fast path: the guard's current sid needs no stat at all.
row "an unknown name under the caller's own sid is unregistered without evidence" \
    "unregistered" classify "20991231-235959-anything.bin" "20991231-235959"
row "the same name with no ctx sid and no evidence is no-sid" \
    "no-sid" classify "20991231-235959-anything.bin"
run_rows
case_end

case_begin "ambiguous-kind-table" "hooks/lib/plans-artifact-registry.js"
# With a test-only table in which 'x-y.txt' and 'y.txt' are both kinds,
# 'a-x-y.txt' splits two ways — ambiguous is reported, never a silent pick.
row "a name that parses under two sid prefixes is ambiguous" "ambiguous" parse-injected "a-x-y.txt"
row "and a name with a single parse is not" "not-ambiguous" parse-injected "a-q-y.txt"
run_rows
case_end

case_begin "session-progress-name-boundaries" "hooks/lib/plans-artifact-registry.js"
# #2594: the progress artifact is <sid>-session-progress.md. Its old name <sid>-progress.md
# collided with user-requested topics ending in "progress" (ambiguous under two sid splits).
PG_SID="9d66b47d-8d7d-4798-a4ce-83a78b939281"
while IFS='| ' read -r name want; do
    case "$name" in ''|\#*) continue ;; esac
    name="${name//__SID__/$PG_SID}"; want="${want//__SID__/$PG_SID}"
    row "session-progress: $name parses as $want" "$want" parse-kind "$name"
done <<'TABLE'
__SID__-session-progress.md                     | artifact:progress:__SID__
__SID__-user-requested-project-progress.md      | artifact:user-requested:__SID__
# the old name matches no kind at any split once the regex is session-progress\.md
__SID__-progress.md                             | null
# Documented residual (tracked separately: sid-boundary guessing): a user-requested topic
# ending in "session" also reads as progress at a longer sid; a parser change must surface here.
__SID__-user-requested-x-session-progress.md    | ambiguous
TABLE
run_rows
case_end

case_begin "format-tokens-and-kind-sets" "hooks/lib/plans-artifact-registry.js"
row "FORMAT_TOKENS lists exactly the six review formats" \
    "detail-plan,outline-plan,review-security-shared,security-code,security-plan,test-review" format-tokens
row "no format token is a dash-suffix of another" "none" suffix-collisions
row "MIGRATABLE_KINDS is a subset of CONTROL_KINDS" "subset" migratable-subset
row "a switched control kind is migratable" "yes" migratable "detail-plan-terminal.txt"
row "the short-lived guard-attempt marker is not migratable" "no" migratable "guard-attempt.tmp"
row "legacyBasename is the pre-#2434 <sid>-<name> spelling" \
    "$SID_UUID-detail-plan-terminal.txt" legacy "$SID_UUID" "detail-plan-terminal.txt"
row "getPlansArtifactPath throws on an unregistered kind" "threw" artifact-path-unknown
row "SOURCE_LINT_EXCEPTIONS is an array" "array" lint-exceptions
# #2478: the loop records the fallback round itself, so the `review-rounds` kind drops the pending and
# discarded hand-off files; the plan-stage fallback raw is the plan-fallback-raw artifact kind.
# #1993 S12: <fmt>-codex-context.md is the codex-context kind under the session's own sid, not <sid>-<fmt>.
RR_SID="9d66b47d-8d7d-4798-a4ce-83a78b939281"
while IFS='| ' read -r name want; do
    [ -z "$name" ] && continue
    want="${want//__SID__/$RR_SID}"
    row "kind set: $name parses as $want" "$want" parse-kind "$RR_SID-$name"
done <<'TABLE'
detail-plan-review-rounds.jsonl                     | control:review-rounds:__SID__
security-plan-review-rounds-unrecorded.jsonl        | control:review-rounds:__SID__
detail-plan-review-rounds-fallback-pending.json     | null
test-review-review-rounds-fallback-discarded.json   | null
outline-fallback-raw.md                             | artifact:plan-fallback-raw:__SID__
detail-fallback-raw.md                              | artifact:plan-fallback-raw:__SID__
security-plan-fallback-raw.md                       | artifact:plan-fallback-raw:__SID__
test-review-fallback-raw.md                         | artifact:test-review-fallback-raw:__SID__
security-code-fallback-raw.md                       | artifact:security-code-fallback-raw:__SID__
codex-context.md                                   | control:codex-context:__SID__
test-review-codex-context.md                        | control:codex-context:__SID__
security-code-codex-context.md                      | control:codex-context:__SID__
pm-destination.json                                 | control:pm-destination:__SID__
TABLE
run_rows
case_end

case_begin "sid-grammar-single-source" "hooks/lib/plans-artifact-registry.js"
# C1: the sid grammar lives in state-io/core.js only. The registry imports it
# and holds no sid regex of its own.
SRC=""
[ -f "$REG_JS" ] && SRC="$(cat "$REG_JS")"
check "the registry names SESSION_ID_VALID_RE" "yes" \
    "$(printf '%s' "$SRC" | grep -q 'SESSION_ID_VALID_RE' && printf yes || printf no)"
check "and requires it from state-io/core" "yes" \
    "$(printf '%s' "$SRC" | grep -Eq "require\([^)]*state-io/core" && printf yes || printf no)"
check "and does not redefine the sid character class" "absent" \
    "$(printf '%s' "$SRC" | grep -Fq '[A-Za-z0-9_-]+$' && printf present || printf absent)"
case_end
true
