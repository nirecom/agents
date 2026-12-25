#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/path-ledger-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, concern-ledger, pwsh-not-required
#
# #2929: a finding in the extra delta after a round 1 approval enters a new ledger and ends exit 2; an extra delta
# that approves stays exit 0. The real loop runs from a throwaway checkout; review-plan-codex is a stub.
# Sibling: feature-2929-extra-delta-findings.sh (a session that has a ledger, and the prompt).
# TL3 gap: no real codex; that it answers in the round 1 form is assumed.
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

case_begin "extra-delta-finding-without-a-ledger-detail-plan" "bin/lib/codex-review-loop/path-ledger-pass.sh"
approved_without_ledger bp detail-plan
extra_codex bp detail-plan
assert_new_finding bp detail-plan C1
case_end

case_begin "extra-delta-finding-without-a-ledger-test-review" "bin/lib/codex-review-loop/path-ledger-pass.sh"
approved_without_ledger bt test-review
extra_codex bt test-review
assert_new_finding bt test-review C1
case_end

case_begin "extra-delta-approval-with-a-ledger" "bin/lib/codex-review-loop/path-ledger-pass.sh"
approved_with_ledger ok detail-plan
edit_input ok detail-plan THREE
run_fmt ok detail-plan
assert_eq "an approving extra delta stays exit 0" "0 extra-delta" "$L_RC $(row ok detail-plan -1 scope)"
assert_old_kept ok detail-plan
case_end

finish
