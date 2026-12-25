#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/review-plan-codex, bin/lib/codex-review-loop/path-ledger-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, concern-ledger, review-prompt, pwsh-not-required
#
# #2929: the extra delta after an approval is a first review of the new edit. In a session that has a ledger, a
# finding in it enters the ledger under a new ID and ends exit 2, and codex gets the round 1 instructions. The
# extra delta runs the REAL review-plan-codex over a fake codex; the earlier rounds use a stub reviewer.
# Siblings: feature-2929-extra-delta-findings-no-ledger.sh, feature-2929-extra-delta-findings-fallback.sh.
# TL3 gap: no real codex; that it answers in the round 1 form is assumed from the instructions it gets.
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

# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
LOG="$FX_TMP/cxlog"
cxf_write_codex "$FX_TMP/cxbin" "$LOG"
export PATH="$FX_TMP/cxbin:$PATH"
printf '%s\n' "${NEW[@]}" > "$FX_TMP/new-finding.txt"
export CXF_REPLY_FILE="$FX_TMP/new-finding.txt"
mv "$ROOT/bin/review-plan-codex" "$FX_TMP/stub-reviewer"
cp "$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex" "$FX_TMP/real-reviewer"
use_reviewer() { cp "$FX_TMP/$1-reviewer" "$ROOT/bin/review-plan-codex"; chmod +x "$ROOT/bin/review-plan-codex"; }
ROUND2_RULES="$( . "$ROOT/bin/lib/review-plan-codex/hierarchy.sh" >/dev/null 2>&1; rpc_round2_rules )"

# extra_real <sid> <fmt> — the extra delta through the real reviewer. Sets PROMPT.
extra_real() {
    rm -f "$LOG"/calls "$LOG"/prompt.*
    use_reviewer real
    extra_codex "$1" "$2"
    PROMPT="$(cat "$LOG/prompt.1" 2>/dev/null)"
    assert_eq "$2 precondition: codex ran once" "1" "$(cxf_calls "$LOG")"
}
# assert_round1_prompt <fmt> — PROMPT has the round 1 answer form and none of the round 2 rules.
assert_round1_prompt() {
    assert_contains "$1: codex is asked for new numbered concerns" "1. [HIGH|MEDIUM|LOW] " "$PROMPT"
    assert_eq "$1 precondition: the round 2 rules are known" "8" "$(printf '%s\n' "$ROUND2_RULES" | grep -c .)"
    assert_eq "$1: codex gets none of the round 2 rules" "0" "$(printf '%s\n' "$PROMPT" | grep -cxFf <(printf '%s\n' "$ROUND2_RULES"))"
}

case_begin "extra-delta-finding-with-a-ledger-detail-plan" "bin/lib/codex-review-loop/path-ledger-pass.sh"
use_reviewer stub
approved_with_ledger ap detail-plan
extra_real ap detail-plan
assert_new_finding ap detail-plan C2
assert_old_kept ap detail-plan
assert_round1_prompt detail-plan
case_end

case_begin "extra-delta-finding-with-a-ledger-test-review" "bin/lib/codex-review-loop/path-ledger-pass.sh"
use_reviewer stub
approved_with_ledger at test-review
extra_real at test-review
assert_new_finding at test-review C2
assert_old_kept at test-review
assert_round1_prompt test-review
case_end

finish
