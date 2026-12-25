#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, concern-ledger, cc-fallback, pwsh-not-required
#
# #2929: the extra delta reviewed by the CC fallback. The brief names the round whose form allows new findings, and
# the finding enters the ledger under a new ID and ends exit 2, with or without a ledger from the earlier rounds.
# Sibling: feature-2929-extra-delta-findings.sh (the codex path).
# TL3 gap: no real reviewer agent; that it answers in the round 1 form is assumed from the round the brief names.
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

case_begin "fallback-extra-delta-finding-with-a-ledger" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
approved_with_ledger ca detail-plan
extra_fallback ca detail-plan
assert_new_finding ca detail-plan C2
assert_old_kept ca detail-plan
case_end

case_begin "fallback-extra-delta-finding-without-a-ledger" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
approved_without_ledger cb test-review
extra_fallback cb test-review
assert_new_finding cb test-review C1
case_end

# Round 2 is the cap: judged inside it, a MEDIUM alone would downgrade to APPROVED.
case_begin "fallback-extra-delta-medium-at-the-cap" "bin/run-codex-review-loop"
approved_without_ledger cm detail-plan
edit_input cm detail-plan THREE
run_fmt cm detail-plan --cap 2 --fallback-brief
assert_eq "precondition: the brief exits 0" "0" "$L_RC"
report "$FX_TMP/fb-cm.md" NEEDS_REVISION "1. [MEDIUM] a new gap in the edit"
run_fmt cm detail-plan --cap 2 --prestaged-report "$FX_TMP/fb-cm.md" --prestaged-producer "$(producer_of detail-plan)" --prestaged-exec PERFORMED
assert_new_finding cm detail-plan C1
case_end

finish
