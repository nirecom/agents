#!/bin/bash
# tests/skills/feature-1610-worktree-transition-text.sh
# Tests: bin/workflow/next-step, hooks/workflow-gate/worktree-entry-gate.js, hooks/enforce-worktree/worktree-remedy.js, bin/workflow/lib/next-step/
# Tags: prompt, skill, worktree, duplication-policy, TL1, pwsh-not-required, scope:issue-specific, test-lang-exception:text-only
#
# Issue #1610 — static half of the worktree-transition duplication policy, code side only.
# The runtime side (entry procedure never leaking into a hook's emitted reason) is
# pinned by T1 Section H6/H7 against real hook stdout — source grep cannot decide it,
# because worktree-remedy.js legitimately carries /worktree-start in its default branch.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# STEP_HINT moved out of the bin/workflow/next-step entrypoint when it was split
# into bin/workflow/lib/next-step/ (#1756); steps.js now owns the hint strings.
NEXT_STEP="$SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/next-step/steps.js"
ENTRY_GATE="$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate/worktree-entry-gate.js"
REMEDY="$SCRIPT_CHECKOUT_ROOT/hooks/enforce-worktree/worktree-remedy.js"

require_source() {
    local path="$1" label="$2"
    if [ ! -f "$path" ]; then skip "$label (source not implemented yet)"; return 1; fi
    return 0
}

check_has() { if grep -qF "$2" "$3"; then pass "$1"; else fail "$1 -- literal [$2] absent from $3"; fi; }
check_lacks() { if grep -qF "$2" "$3"; then fail "$1 -- literal [$2] present in $3"; else pass "$1"; fi; }

# X6 / X7 — both hook modules point at the fragment rather than restating it.
run_X6() {
    require_source "$ENTRY_GATE" "X6: worktree-entry-gate.js carries the fragment path" || return
    check_has "X6: worktree-entry-gate.js carries the fragment path" \
        "skills/_shared/worktree-transition.md" "$ENTRY_GATE"
}

run_X7() {
    require_source "$REMEDY" "X7: worktree-remedy.js carries the fragment path" || return
    check_has "X7: worktree-remedy.js carries the fragment path" \
        "skills/_shared/worktree-transition.md" "$REMEDY"
}

# X11 — the workflow step hint routes the reader to the same fragment.
run_X11() {
    require_source "$NEXT_STEP" "X11: next-step STEP_HINT references the fragment" || return
    check_has "X11: next-step STEP_HINT references the fragment" \
        "worktree-transition.md" "$NEXT_STEP"
}

# X12 — duplication policy, code side:
#   (c) Tier 3 alone spells out both escape hatches
#   (d) the entry procedure never appears in the Tier 3 gate source
# The runtime counterpart lives in T1 H6/H7.
run_X12() {
    local label

    label="X12c: Tier 3 gate names both escape hatches"
    if require_source "$ENTRY_GATE" "$label"; then
        if grep -qF "WORKFLOW_ENFORCE_WORKTREE_OFF" "$ENTRY_GATE" \
            && grep -qF "WORKFLOW_ENFORCE_WORKFLOW_OFF" "$ENTRY_GATE"; then
            pass "$label"
        else
            fail "$label -- one or both sentinel literals missing from $ENTRY_GATE"
        fi
    fi

    label="X12d: Tier 3 gate source omits the entry procedure"
    if require_source "$ENTRY_GATE" "$label"; then
        local found="" lit
        for lit in 'EnterWorktree' 'cd "' 'git rev-parse'; do
            grep -qF "$lit" "$ENTRY_GATE" && found="$found [$lit]"
        done
        if [ -z "$found" ]; then pass "$label"
        else fail "$label -- forbidden literals present:$found"; fi
    fi
}

# X12g — X12d's mechanics-literal check, extended to the next-step CLI.
run_X12g() {
    local label="X12g: next-step CLI has no unaccounted cd-mechanic occurrence"
    if require_source "$NEXT_STEP" "$label"; then
        check_lacks "$label" 'cd "' "$NEXT_STEP"
    fi
}

case_begin "entry-gate-carries-fragment-path" "hooks/workflow-gate/worktree-entry-gate.js"
run_X6
case_end
case_begin "remedy-carries-fragment-path" "hooks/enforce-worktree/worktree-remedy.js"
run_X7
case_end
case_begin "step-hint-references-fragment" "bin/workflow/lib/next-step/"
run_X11
case_end
case_begin "duplication-policy-static" "hooks/workflow-gate/worktree-entry-gate.js"
run_X12
case_end
case_begin "next-step-omits-cd-mechanics" "bin/workflow/lib/next-step/"
run_X12g
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
