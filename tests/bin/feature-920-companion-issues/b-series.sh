#!/bin/bash
# tests/bin/feature-920-companion-issues/b-series.sh
# Tests: bin/workflow/workflow-init-driver, bin/workflow/lib/workflow-init/phases/wip-check.js, skills/clarify-intent/scripts/companion-search.sh
# Tags: companion-issues, workflow-init, clarify-intent, scope:issue-specific
#
# B-series: aggregate WIP check (B2), companion-search GitHub gate (B6) and
# non-GitHub gate (B9) contracts in the script and driver sources.
# L3 gap: live companion-search invocation and AskUserQuestion reason rendering are not exercised;
# mitigated at WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh: skill-orchestration).

set -u

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# B2: Aggregate WIP check — the former WI-5 step prose moved into the driver
# phase bin/workflow/lib/workflow-init/phases/wip-check.js (workflow-init
# driver rewrite). Protected concept unchanged: the aggregate classification
# (any_other → conflict ask / ALL_NONE → fresh claim + Path B force) exists.
WIP_PHASE="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/workflow-init/phases/wip-check.js"
if [ -f "$WIP_PHASE" ]; then
    b=0; c=0; d=0
    grep -qF 'askId: "wip_conflict"' "$WIP_PHASE" && b=1
    grep -qF "noneIssues.length === issues.length" "$WIP_PHASE" && c=1
    grep -qF "force_path_b" "$WIP_PHASE" && d=1
    if [ "$b" -eq 1 ] && [ "$c" -eq 1 ] && [ "$d" -eq 1 ]; then
        pass "B2: aggregate WIP check lives in wip-check.js"
    else
        fail "B2: aggregate WIP check incomplete (conflict=$b all-none=$c force-b=$d)"
    fi
else
    fail "B2: wip-check.js not found"
fi

# B6: companion-search.sh handles the GitHub gate.
COMPANION_SCRIPT="$__LIB_SCRIPT_CHECKOUT_ROOT/skills/clarify-intent/scripts/companion-search.sh"
if [ -f "$COMPANION_SCRIPT" ] && grep -qE "is-github-dotcom-remote|NON_GITHUB" "$COMPANION_SCRIPT"; then
    pass "B6: companion-search.sh has GitHub gate"
else
    fail "B6: companion-search.sh GitHub gate missing"
fi

# B9: WI-2 non-GitHub gate — the step-range prose ("skip WI-3..WI-8, run
# WI-9..WI-12 normally") moved into the driver entrypoint
# bin/workflow/workflow-init-driver (workflow-init driver rewrite). Protected
# concept unchanged: NON_GITHUB=1 short-circuits the gh-dependent phases but
# still writes context.md and emits done/Path C.
DRIVER_BIN="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/workflow/workflow-init-driver"
if [ -f "$DRIVER_BIN" ]; then
    a=0; b=0
    grep -qF 'process.env.NON_GITHUB === "1"' "$DRIVER_BIN" && a=1
    NONGH_BLOCK=$(awk '/if \(nonGithub\) \{/{flag=1} flag{print} flag && /^  \}/{flag=0}' "$DRIVER_BIN" 2>/dev/null || true)
    if echo "$NONGH_BLOCK" | grep -q "writeContext" \
        && echo "$NONGH_BLOCK" | grep -qF 'emitDone(ckptFile, "C")'; then b=1; fi
    if [ "$a" -eq 1 ] && [ "$b" -eq 1 ]; then
        pass "B9: NON_GITHUB gate short-circuits driver to done/Path C (context.md still written)"
    else
        fail "B9: NON_GITHUB gate incomplete (env-gate=$a short-circuit=$b)"
    fi
else
    fail "B9: workflow-init-driver not found"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
