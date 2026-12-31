#!/usr/bin/env bash
# tests/bin/feature-2434-review-loop-control-paths.sh
# Tests: skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, skills/review-code-security/scripts/run-codex-review-loop.sh, skills/review-tests/scripts/run-codex-review-loop.sh, bin/run-codex-review-loop
# Tags: feature-2434, control-dir, codex-review-loop, TL2, scope:issue-specific, pwsh-not-required
#
# #2434 Step 5-9 / Step 10: the five stage wrappers keep their control files in
# $WORKFLOW_STATE_DIR/<sid>.control/ and leave only artifacts in PLANS_DIR.
set -uo pipefail

# TL2 — the real wrappers and loop, reviewers stubbed (shared fixture below).
# TL3 gap: the real codex CLI wording. Sibling suites of the same fixture:
# feature-2434-review-loop-control-halt.sh, -legacy-state.sh, -risk-signal.sh.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2434-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2434-review-loop/fixture.sh"

for f in bin/workflow-control-dir hooks/workflow-state/state-io/control-dir.js; do
    [ -f "$SCRIPT_CHECKOUT_ROOT/$f" ] || fail "implementation missing: $f"
done

case_begin "all-five-formats-write-control-dir-only" "bin/run-codex-review-loop"
while IFS='|' read -r NAME SKILL FMT LFMT PROD; do
    SID="cp-$NAME"
    seed_sid "$SID"
    rt_input "$SKILL" "$SID"
    wrap "$SKILL" "$SID"
    C="$(ctl "$SID")"
    assert_eq "$NAME: round 1 with an open HIGH continues (rc 1)" "1" "$W_RC"
    assert_eq "$NAME: <sid>.control/ exists" "dir" "$(state "$C")"
    assert_eq "$NAME: round counter in the control dir" "present" "$(state "$C/$FMT-round-number.txt")"
    assert_eq "$NAME: concern ledger in the control dir" "present" "$(state "$C/$LFMT-concern-ledger.txt")"
    assert_eq "$NAME: round-1 delta in the control dir" "present" "$(state "$C/$LFMT-round-1-delta-$PROD.txt")"
    assert_eq "$NAME: context-built marker in the control dir" "present" "$(state "$C/codex-context.$FMT.built")"
    assert_eq "$NAME: PLANS_DIR keeps artifacts only" "" "$(plans_leftovers "$SID")"
done <<EOF
$FORMATS
EOF
assert_eq "test-review: changed-files scope list in the control dir" "present" \
    "$(state "$(ctl cp-test-review)/changed-files.txt")"
assert_eq "no reviewer log at the PLANS_DIR root" "absent" "$(state "$P/plan.jsonl")"
TEMPS=""
for f in "$P"/.sg-* "$P"/.prev-*; do [ -e "$f" ] && TEMPS="$TEMPS ${f##*/}"; done
assert_eq "no .sg-/.prev- temp file in PLANS_DIR" "" "${TEMPS# }"
case_end

case_begin "terminal-guard-all-five-formats" "bin/run-codex-review-loop"
# C9: every format honours a terminal already written to its control dir (exit 8).
[ -f "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/state-io/control-dir.js" ] || \
    fail "implementation missing: hooks/workflow-state/state-io/control-dir.js"
while IFS='|' read -r NAME SKILL FMT LFMT PROD; do
    SID="tg-$NAME"
    seed_sid "$SID"
    mkdir -p "$(ctl "$SID")"
    printf '2\n\n' > "$(ctl "$SID")/$FMT-terminal.txt"
    wrap "$SKILL" "$SID"
    assert_eq "$NAME: re-run after terminal in control dir -> exit 8" "8" "$W_RC"
    assert_eq "$NAME: terminal still present in control dir" "present" \
        "$(state "$(ctl "$SID")/$FMT-terminal.txt")"
done <<EOF
$FORMATS
EOF
case_end

case_begin "plans-dir-terminal-is-not-read-outline-detail" "skills/make-outline-plan/scripts/run-codex-review-loop.sh"
# #3380: a terminal under its pre-#2434 PLANS_DIR name neither blocks outline-plan and
# detail-plan nor is moved; the review-only counterpart is plans-dir-terminal-is-not-read in
# feature-2434-review-loop-control-halt.sh.
[ -f "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/state-io/control-dir.js" ] || \
    fail "implementation missing: hooks/workflow-state/state-io/control-dir.js"
for FMT_SKILL in "outline-plan:make-outline-plan" "detail-plan:make-detail-plan"; do
    FMT="${FMT_SKILL%%:*}"; SKILL="${FMT_SKILL#*:}"
    SID="lt2-$FMT"
    seed_sid "$SID"
    printf '2\n\n' > "$P/$SID-$FMT-terminal.txt"
    export CLF_ARGV_LOG="$TMP/lt2-argv-$FMT.txt"
    : > "$CLF_ARGV_LOG"
    wrap "$SKILL" "$SID"
    assert_eq "$FMT: round 1 runs with its open HIGH (rc 1, not 8)" "1" "$W_RC"
    assert_ne "$FMT: the reviewer was called" "" "$(tr -d '\r\n' < "$CLF_ARGV_LOG")"
    assert_eq "$FMT: the PLANS_DIR file is left as it was" "2" \
        "$(clf_read "$P/$SID-$FMT-terminal.txt")"
    assert_eq "$FMT: no terminal in the control dir" "absent" \
        "$(state "$(ctl "$SID")/$FMT-terminal.txt")"
    unset CLF_ARGV_LOG
done
case_end

finish
