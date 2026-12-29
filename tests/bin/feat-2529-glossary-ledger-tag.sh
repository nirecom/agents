#!/usr/bin/env bash
# tests/bin/feat-2529-glossary-ledger-tag.sh
# Tests: bin/concern-ledger, bin/lib/concern-ledger/drift-tag.sh, bin/review-loop-upstream, bin/check-glossary-ledger-rescan, bin/check-glossary-drift
# Tags: TL1, TL2, concern-ledger, glossary, glossary-drift, ledger-tag, ledger-rescan, issue-2529, issue-3314, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
# #2529 T8-1..4 (plan formats), T8-7, T8-11 and #3314 S4: a [glossary-drift …] concern is never
# rejected; only accept closes it, once a rescan no longer finds the drift in the text. Split on the
# time budget: -core-review.sh (review formats), -reading.sh (T8-6, T8-9..15 but T8-11).
# TL3 gap (what this test does NOT catch): a live reviewer/planner emitting the tag.
# Closest-to-action mitigation: core-four-formats runs the real rescan on real text.
set -uo pipefail
export TEST_FIXTURE_GROUP=feat-2529-glossary-ledger-tag

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
LT_ROOT="$(make_tmp)"
readonly LT_ROOT
trap 'rm -rf "$LT_ROOT"' EXIT
harness_isolate "$LT_ROOT/iso"
mkdir -p "$LT_ROOT/transcripts" "$LT_ROOT/proj"
export CLAUDE_TRANSCRIPT_BASE_DIR="$LT_ROOT/transcripts"
harness_git_init "$LT_ROOT/proj"
export CLAUDE_PROJECT_DIR="$LT_ROOT/proj"
unset CLAUDE_CODE_SESSION_ID
cd "$LT_ROOT" || exit 1

LT_PARTS="$SCRIPT_CHECKOUT_ROOT/tests/bin/feat-2529-glossary-ledger-tag"
. "$LT_PARTS/common.sh"

# T8-1..4: reject refused, accept refused while the drift is in the text, accept once it
# is fixed closes the concern, untagged keeps reject.
case_begin "tagged-concern-plan-formats" "bin/concern-ledger"
LT_CORE_FORMATS="$LT_CORE_PLAN_FORMATS"
. "$LT_PARTS/core-four-formats.sh"
case_end

# T8-11: stages without a ledger (intent, docs) are untouched by the ledger path.
case_begin "ledgerless-stages-unchanged" "bin/check-glossary-drift"
. "$LT_PARTS/no-ledger.sh"
case_end

# T8-7 (static half; the load half lives in fix-2025-safe-state-path.sh).
case_begin "tag-rule-has-one-owner" "bin/lib/concern-ledger/drift-tag.sh"
. "$LT_PARTS/single-rule.sh"
case_end

# #3314 S4: only a rescan that answers 0 closes a tagged concern.
case_begin "rescan-verdicts-decide-accept" "bin/lib/concern-ledger/drift-tag.sh"
. "$LT_PARTS/rescan-verdicts.sh"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
