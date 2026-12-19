#!/usr/bin/env bash
# tests/agents/feature-1993-reviewer-input-wording.sh
# Tests: bin/lib/review-plan-codex/prompts-review-only.sh
# Tags: TL1, review-tests, input-contract, test-reviewer, scope:issue-specific
#
# #1993 S7: the reviewer instructions speak the 3-section input contract, not "source file(s)".
# Sibling of tests/skills/fix-1455-test-reviewer-input-contract.sh (at its size limit).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# no_source_files <label> <file> — the file exists and no longer says "source file(s)".
no_source_files() {
    local label="$1" f="$SCRIPT_CHECKOUT_ROOT/$2"
    if [ ! -f "$f" ]; then
        fail "$label: $2 missing"
    elif grep -nF "source file(s)" "$f" >/dev/null; then
        fail "$label: $2 still says \"source file(s)\" ($(grep -nF "source file(s)" "$f" | cut -d: -f1 | tr '\n' ' '))"
    else
        pass "$label: $2 no longer says \"source file(s)\""
    fi
}

case_begin "codex-prompt-no-source-files" "bin/lib/review-plan-codex/prompts-review-only.sh"
no_source_files "W2" "bin/lib/review-plan-codex/prompts-review-only.sh"
case_end

# names_three_sections <label> <text> — the text speaks the 3-section contract by its section names.
names_three_sections() {
    local label="$1" text="$2" s
    # Case-sensitive -F ("nventory" covers both cases): MSYS grep -i aborts on non-ASCII bytes.
    for s in "Review targets" "Deleted tests" "nventory"; do
        if printf '%s\n' "$text" | grep -qF -- "$s"; then pass "$label names \"$s\""; else fail "$label does not name \"$s\""; fi
    done
}
# build_prompt <round> — rpc_prompt_test_review with the shared head stubbed to mark where the
# contract injection ends, so the instruction that follows can be read on its own.
build_prompt() {
    bash -c '
        SCRIPT_DIR="$1/bin"; ROUND="$2"; PLAN_CONTENT="PLAN-BODY"; LEDGER_CONCERNS=""
        codex_core_emit_failed() { echo "FAILED: $*"; exit 4; }
        rpc_build_context_block() { :; }
        rpc_prompt_head() { RPC_HEAD="[[HEAD]]${1:-}[[END HEAD]]"; }
        rpc_round2_body() { printf "ROUND2-BODY"; }
        . "$1/bin/lib/review-plan-codex/prompts-review-only.sh"
        rpc_prompt_test_review
        printf "%s" "$CODEX_PROMPT"
    ' _ "$SCRIPT_CHECKOUT_ROOT" "$1" 2>&1 | tr -d '\r'
}

case_begin "codex-prompt-speaks-three-section-contract" "bin/lib/review-plan-codex/prompts-review-only.sh"
P1_INSTR="$(build_prompt 1)"
P1_INSTR="${P1_INSTR#*\[\[END HEAD\]\]}"
names_three_sections "W4 round 1 instruction (after the injected contract)" "$P1_INSTR"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
