#!/usr/bin/env bash
# tests/bin/feature-3077-upstream-list-classify.sh
# Tests: bin/review-loop-upstream, bin/lib/review-loop-upstream/list.sh, bin/lib/concern-ledger/upstream-recommend.sh, bin/lib/concern-ledger/upstream-tag.sh
# Tags: TL2, review-loop, upstream-inconsistency, concern-ledger, table-driven, idempotency, issue-3077, scope:issue-specific, pwsh-not-required
# #3077 S2 / S3 / S5: the effective recommend reads the decision history, and `list` classifies each
# row as ask or auto-a (recording auto-a once as an automatic A). A top-level entry of its own so the
# #2814 course-correction suite keeps its own time budget; fragments live in the sibling directory.
# TL3 gap: whether the live upstream-pause dialog shows only the ask rows.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
UP_ROOT="$(make_tmp)"
readonly UP_ROOT
trap 'cd / 2>/dev/null; rm -rf "$UP_ROOT"' EXIT
harness_isolate "$UP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$UP_ROOT/transcripts")"
export CLAUDE_TRANSCRIPT_BASE_DIR
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
cd "$UP_ROOT" || exit 1
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2814-upstream/common.sh"

FMT=detail-plan
yn() { if "$@"; then printf yes; else printf no; fi; }
col_of() { printf '%s\n' "$1" | awk -F'\t' -v k="$2" -v n="$3" '{id=$2; sub(/^C/,"",id)} id==k {print $n; f=1; exit} END{if(!f) printf "<no-row>"}'; }

# Pattern A dispatcher: fragments are sourced in order into this process (one total).
ULC_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3077-upstream-list-classify"
case_begin "ulc-recommend-history" "bin/lib/concern-ledger/upstream-recommend.sh"
# shellcheck source=./feature-3077-upstream-list-classify/recommend-history.sh
. "$ULC_DIR/recommend-history.sh"
case_end
case_begin "ulc-list-classify" "bin/lib/review-loop-upstream/list.sh"
# shellcheck source=./feature-3077-upstream-list-classify/list-classify.sh
. "$ULC_DIR/list-classify.sh"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
