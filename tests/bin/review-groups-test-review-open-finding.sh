#!/usr/bin/env bash
# Tests: bin/lib/review-groups/chunk-list.js, bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/path-ledger-pass.sh
# Tags: TL2, scope:common, review-groups, codex-review-loop, test-review, delta-review, concern-ledger, pwsh-not-required, test-lang-exception:e2e
#
# A test review of a committed and two staged tests (#3337): each is reviewed, and a later round that leaves a
# test unread closes no finding. The real assemble, loop and review-plan-codex run; only the codex CLI is the shared fake.
# TL3 gap (what this test does NOT catch):
# - a real codex that skips a test of its group
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-review-groups-codex.sh runs a real one.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/review-groups-run/_lib.sh"
# shellcheck source=tests/bin/review-groups-test-review/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/review-groups-test-review/_lib.sh"

# tests/t.sh is a committed change, the other two are staged.
tr_seed rg-tr2
rgt_file "$REPO/tests/t.sh" 24
git -C "${REPO:?}" commit -q -m "a committed test" -- tests/t.sh
for name in a b; do rgt_file "$REPO/tests/$name.sh" 24; done
git -C "${REPO:?}" add tests/a.sh tests/b.sh
LEDGER_FILE="$(ctl "$SID")/test-review-concern-ledger.txt"
# open_high <text> — how many open HIGH rows of the ledger hold the text.
open_high() { grep -E '^C[0-9]+\|HIGH\|open\|' "$LEDGER_FILE" 2>/dev/null | grep -cF -- "$1"; }

case_begin "a-full-round-reads-committed-tests-whatever-the-plan-limit" "bin/lib/review-groups/chunk-list.js"
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff-real" CXF_SEEN="$CXF_LOG_DIR/seen" CXF_REPLY_1=$'NEEDS_REVISION\n1. [HIGH] '"$FINDING"
trin
export CODEX_REVIEW_MAX_PLAN_LINES=5
trloop
unset CODEX_REVIEW_MAX_PLAN_LINES
assert_eq "precondition: the input is over the plan limit" "yes" "$([ "$(wc -l < "$P/$SID-tr.md")" -gt 5 ] && echo yes || echo no)"
assert_eq "the round is reviewed, not handed over" "1" "$L_RC"
assert_contains "every test is reviewed" "3/3 files" "$L_OUT"
assert_contains "the reviewer reads the committed test" "+t.sh line 24" "$(rgt_seen)"
assert_contains "the reviewer reads a staged test" "+a.sh line 24" "$(rgt_seen)"
assert_eq "precondition: the finding is open" "1" "$(open_high "$FINDING")"
case_end

case_begin "a-review-with-an-unread-test-closes-no-finding" "bin/lib/codex-review-loop/baseline-pass.sh"
# One group: a group with no diff read at all fails the review instead of dropping the test.
export CODEX_REVIEW_MAX_DIFF_LINES=500
author_edit tests/a.sh
author_edit tests/t.sh
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff=tests/a.sh"
trin
trloop
assert_contains "precondition: a test was not read" "## Codex Review Scope: TRUNCATED" "$L_OUT"
assert_contains "precondition: it is named" "Dropped (1): tests/t.sh" "$L_OUT"
assert_eq "an APPROVED answer does not end the cycle" "1" "$L_RC"
assert_eq "the finding stays open" "1" "$(open_high "$FINDING")"
case_end

case_begin "a-rejection-with-an-unread-test-keeps-the-finding-it-did-not-name" "bin/lib/codex-review-loop/path-ledger-pass.sh"
tr_seed rg-tr5
LEDGER_FILE="$(ctl "$SID")/test-review-concern-ledger.txt"
SECOND="a temp file is left behind"
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff-real" CXF_REPLY_1=$'NEEDS_REVISION\n1. [HIGH] '"$FINDING"$'\n2. [HIGH] '"$SECOND"
trin
trloop
assert_eq "precondition: both findings are open" "1 1" "$(open_high "$FINDING") $(open_high "$SECOND")"
author_edit tests/a.sh
author_edit tests/t.sh
cxf_reset "$CXF_LOG_DIR"
export CXF_MCP="diff=tests/a.sh" CXF_REPLY_1=$'NEEDS_REVISION\nC1: still reaches the shell'
trin
trloop
assert_contains "precondition: a test was not read" "## Codex Review Scope: TRUNCATED" "$L_OUT"
assert_eq "the round is not approved" "1" "$L_RC"
assert_eq "both findings stay open" "1 1" "$(open_high "$FINDING") $(open_high "$SECOND")"
case_end

finish
