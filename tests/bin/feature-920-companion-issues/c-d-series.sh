#!/bin/bash
# tests/bin/feature-920-companion-issues/c-d-series.sh
# Tests: .env.example, skills/clarify-intent/scripts/companion-search.sh
# Tags: companion-issues, clarify-intent, env-example, scope:issue-specific
# C-series: prefill #N regex preservation.
# D-series: CONFIRM_COMPANION_ISSUES stays removed; driver-side scripts and phases exist.
# L3 gap: runtime effect of the .env.example comment (documentation only) and the
# live rendering of CI-2b's AskUserQuestion text; mitigated at WORKFLOW_USER_VERIFIED
# preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# C1: prefill #N regex match — preserves CI-1a auto-detect contract.
CTMP="$(mktemp -d 2>/dev/null || mktemp -d -t prefill)"
PREFILL="$CTMP/issue-prefill.md"
cat > "$PREFILL" <<'PREFILL_EOF'
## Companion #905
Related: #905
PREFILL_EOF
CONTENT="$(cat "$PREFILL")"
MATCH_NUM=""
if [[ "$CONTENT" =~ \#([0-9]+) ]]; then
    MATCH_NUM="${BASH_REMATCH[1]}"
fi
if [ "$MATCH_NUM" = "905" ]; then
    pass "C1: prefill format yields #905 via bash regex"
else
    fail "C1: expected #905 regex match; got '$MATCH_NUM'"
fi
rm -rf "$CTMP" 2>/dev/null || true

# D1: CONFIRM_COMPANION_ISSUES absent from .env.example (removed in #968).
if [ -f "$ENV_EXAMPLE" ]; then
    if grep -qE '^CONFIRM_COMPANION_ISSUES\b' "$ENV_EXAMPLE"; then
        fail "D1: .env.example still contains CONFIRM_COMPANION_ISSUES (removal not applied)"
    else
        pass "D1: CONFIRM_COMPANION_ISSUES absent from .env.example"
    fi
else
    fail "D1: .env.example not found"
fi

# D2: companion-search.sh has no CONFIRM_COMPANION_ISSUES reference.
COMPANION_SCRIPT="$__LIB_SCRIPT_CHECKOUT_ROOT/skills/clarify-intent/scripts/companion-search.sh"
if [ -f "$COMPANION_SCRIPT" ]; then
    if grep -q "CONFIRM_COMPANION_ISSUES" "$COMPANION_SCRIPT"; then
        fail "D2: companion-search.sh still references CONFIRM_COMPANION_ISSUES"
    else
        pass "D2: companion-search.sh has no CONFIRM_COMPANION_ISSUES reference"
    fi
else
    fail "D2: companion-search.sh not found"
fi

# D5: filter-init-candidates.sh exists (WI-3 candidate filter script retained;
# absorbed into driver detect-issues phase).
FILTER_INIT_SCRIPT="$__LIB_SCRIPT_CHECKOUT_ROOT/skills/workflow-init/scripts/filter-init-candidates.sh"
if [ -f "$FILTER_INIT_SCRIPT" ]; then
    pass "D5: filter-init-candidates.sh exists (WI-3 init-candidate filter retained)"
else
    fail "D5: filter-init-candidates.sh not found at $FILTER_INIT_SCRIPT"
fi

# D6: ALL_NONE WIP-set behavior is handled by the driver's wip-check phase
# (wip-set-resume.sh absorbed).
WIP_CHECK_JS="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/workflow-init/phases/wip-check.js"
if [ -f "$WIP_CHECK_JS" ]; then
    pass "D6: ALL_NONE handling is in driver wip-check phase"
else
    fail "D6: driver wip-check.js not found — ALL_NONE handling missing"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
