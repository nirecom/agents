#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/path-ledger-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, concern-ledger, pwsh-not-required
#
# #2929: the extra delta is judged outside the cap, so a MEDIUM alone ends exit 2 in the cap round; an open row that
# its answer leaves out stays open. The real loop runs from a throwaway checkout; review-plan-codex is a stub.
# Siblings: feature-2929-extra-delta-findings.sh, feature-2929-extra-delta-findings-no-ledger.sh.
# TL3 gap: no real codex; that it leaves out an earlier concern is simulated by the stub's reply.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_lib.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_extra-delta.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_extra-delta.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

# Round 2 is the cap: judged inside it, a MEDIUM alone would downgrade to APPROVED.
case_begin "extra-delta-medium-at-the-cap" "bin/lib/codex-review-loop/verdict-dispatch.sh"
approved_without_ledger bm detail-plan
reply bm detail-plan any NEEDS_REVISION "1. [MEDIUM] a new gap in the edit"
edit_input bm detail-plan THREE
run_fmt bm detail-plan --cap 2
assert_new_finding bm detail-plan C1
case_end

# An approval closes every open row, so the open C1 is written back by hand; the answer names no earlier ID.
case_begin "extra-delta-keeps-an-open-row-its-answer-leaves-out" "bin/lib/codex-review-loop/path-ledger-pass.sh"
approved_with_ledger ck detail-plan
LED="$(ledger_of ck detail-plan)"
awk -F'|' -v OFS='|' '$1 == "C1" { $3 = "open" } { print }' "$LED" > "$FX_TMP/ck.txt"
cp "$FX_TMP/ck.txt" "$LED"
assert_eq "precondition: C1 is open again" "C1 open" "$(lrow ck detail-plan 'old gap')"
extra_codex ck detail-plan
assert_new_finding ck detail-plan C2
assert_eq "C1, absent from the answer, stays open" "C1 open" "$(lrow ck detail-plan 'old gap')"
case_end

# #3337: a review that left files unread did not re-judge C1, so the row says so instead of looking freshly raised.
case_begin "truncated-extra-delta-marks-the-open-row-stale" "bin/lib/codex-review-loop/path-ledger-pass.sh"
approved_with_ledger ct detail-plan
LED="$(ledger_of ct detail-plan)"
awk -F'|' -v OFS='|' '$1 == "C1" { $3 = "open" } { print }' "$LED" > "$FX_TMP/ct.txt"
cp "$FX_TMP/ct.txt" "$LED"
export FX_SCOPE="TRUNCATED — 1/2 changed files were reviewed."
extra_codex ct detail-plan
unset FX_SCOPE
assert_eq "the new finding is open" "C2 open" "$(lrow ct detail-plan 'a new gap in the edit')"
assert_eq "C1 stays open" "C1 open" "$(lrow ct detail-plan 'old gap')"
assert_eq "C1 is marked stale" "1" "$(grep -cE '^C1\|HIGH\|open\|([^|]*\|){6}[^|]*stale' "$LED")"
case_end

finish
