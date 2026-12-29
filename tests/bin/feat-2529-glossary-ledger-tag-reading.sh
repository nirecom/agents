#!/usr/bin/env bash
# tests/bin/feat-2529-glossary-ledger-tag-reading.sh
# Tests: bin/concern-ledger, bin/lib/concern-ledger/drift-tag.sh, bin/lib/concern-ledger/parse.sh, bin/lib/concern-ledger/finalize.sh, hooks/workflow-state/glossary-check/scope.js
# Tags: TL1, TL2, concern-ledger, glossary, glossary-drift, ledger-tag, issue-2529, scope:issue-specific, pwsh-not-required
# #2529 T8-6 and T8-9..15 except T8-11: how the tag is read — a rescan that cannot answer, untagged
# mentions, grammar, the format-to-stage map, parsers, after ESCALATE. Split from
# feat-2529-glossary-ledger-tag.sh (which keeps T8-7 and T8-11) on the time budget.
# TL3 gap (what this test does NOT catch):
# - a live reviewer/planner emitting the tag.
set -uo pipefail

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

# T8-6: every failure on the accept path refuses (rc 4) and writes nothing.
case_begin "accept-fails-closed" "bin/lib/concern-ledger/drift-tag.sh"
. "$LT_PARTS/fail-closed.sh"
case_end

# T8-9: text that only mentions the words is not tagged.
case_begin "untagged-mention-keeps-reject" "bin/lib/concern-ledger/drift-tag.sh"
. "$LT_PARTS/residual.sh"
case_end

# T8-10: the tag grammar table.
case_begin "tag-grammar" "bin/lib/concern-ledger/drift-tag.sh"
. "$LT_PARTS/tag-grammar.sh"
case_end

# T8-12: one format-to-stage map.
case_begin "format-stage-names" "hooks/workflow-state/glossary-check/scope.js"
. "$LT_PARTS/format-names.sh"
case_end

# T8-13: the tag survives each parser wherever it sits in the text.
case_begin "tag-survives-parsers" "bin/lib/concern-ledger/parse.sh"
. "$LT_PARTS/parse-position.sh"
case_end

# T8-15: after ESCALATE removes the ledger, the tag still rides the JSON.
case_begin "tag-after-escalate" "bin/lib/concern-ledger/finalize.sh"
. "$LT_PARTS/after-escalate.sh"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
