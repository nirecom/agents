#!/usr/bin/env bash
# tests/agents/feature-1993-reviewer-input-wording.sh
# Tests: agents/test-reviewer.md, bin/lib/review-plan-codex/prompts-review-only.sh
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

case_begin "test-reviewer-no-source-files" "agents/test-reviewer.md"
no_source_files "W1" "agents/test-reviewer.md"
case_end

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
CONTRACT="$SCRIPT_CHECKOUT_ROOT/skills/_shared/test-review-input-contract.md"
# The contract's own obligation lines, read from the SSOT rather than copied here.
TARGETS_LINE="$(grep -m1 -F '`## Review targets`' "$CONTRACT" | tr -d '\r')"
INPUT_ERR_LINE="$(grep -m1 -F 'INPUT_ERROR' "$CONTRACT" | tr -d '\r')"

case_begin "test-reviewer-speaks-three-section-contract" "agents/test-reviewer.md"
TR="$SCRIPT_CHECKOUT_ROOT/agents/test-reviewer.md"
TR_BODY="$(tr -d '\r' < "$TR")"
names_three_sections "W3 agents/test-reviewer.md" "$TR_BODY"
if printf '%s\n' "$TR_BODY" | grep -qE 'Review targets.*(in full|every)|(in full|every).*Review targets'; then
    pass "W3 agents/test-reviewer.md obliges a full Read of every Review targets path"
else
    fail "W3 agents/test-reviewer.md has no full-Read obligation for the Review targets paths"
fi
if printf '%s\n' "$TR_BODY" | grep -qE 'INPUT_ERROR <path>'; then
    pass "W3 agents/test-reviewer.md keeps the INPUT_ERROR <path> output"
else
    fail "W3 agents/test-reviewer.md lost the INPUT_ERROR <path> output"
fi
case_end

# #1993 S8: the fallback brief's APPROVED_PLAN lines (intent, outline, detail) are read before judging.
case_begin "test-reviewer-reads-approved-plan-paths" "agents/test-reviewer.md"
AP_LINES="$(printf '%s\n' "$TR_BODY" | grep -F 'APPROVED_PLAN')"
if [ -n "$AP_LINES" ] && printf '%s\n' "$AP_LINES" | grep -qF 'Read'; then
    pass "W5 agents/test-reviewer.md tells the reviewer to Read the brief's APPROVED_PLAN paths"
else
    fail "W5 agents/test-reviewer.md has no instruction to Read the brief's APPROVED_PLAN paths"
fi
# Role-agnostic: a line that names detail must also name intent and outline, so no role is skipped.
if [ -n "$AP_LINES" ] && { ! printf '%s\n' "$AP_LINES" | grep -qF 'detail' \
    || { printf '%s\n' "$AP_LINES" | grep -qF 'intent' && printf '%s\n' "$AP_LINES" | grep -qF 'outline'; }; }; then
    pass "W5 the APPROVED_PLAN instruction covers intent and outline, not detail alone"
else
    fail "W5 the APPROVED_PLAN instruction is missing or limited to detail ($AP_LINES)"
fi
case_end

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
if [ -z "$TARGETS_LINE" ] || [ -z "$INPUT_ERR_LINE" ]; then
    fail "W4 precondition: the contract holds a Review targets line and an INPUT_ERROR line"
fi
for round in 1 2; do
    P="$(build_prompt "$round")"
    if printf '%s' "$P" | grep -qF -- "$TARGETS_LINE"; then
        pass "W4 round $round: the prompt carries the contract's full-Read obligation for Review targets"
    else
        fail "W4 round $round: the prompt lacks \"$TARGETS_LINE\" ($(printf '%s' "$P" | head -c 200))"
    fi
    if printf '%s' "$P" | grep -qF -- "$INPUT_ERR_LINE"; then
        pass "W4 round $round: the prompt carries the contract's INPUT_ERROR rule"
    else
        fail "W4 round $round: the prompt lacks the INPUT_ERROR rule"
    fi
done
P1_INSTR="$(build_prompt 1)"
P1_INSTR="${P1_INSTR#*\[\[END HEAD\]\]}"
names_three_sections "W4 round 1 instruction (after the injected contract)" "$P1_INSTR"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
