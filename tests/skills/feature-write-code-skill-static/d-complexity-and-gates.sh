#!/bin/bash
# Tests: skills/write-code/SKILL.md
# Tags: skill, bin, static, scope:common
# Fragment of tests/skills/feature-write-code-skill-static.sh, sourced after _lib.sh (not
# standalone): the notes on skipped checks, the module-system SSOT and the gate's runtime coverage.
# #3331: the order of gate, judge and launch, the PLANS_DIR=NONE halt, the CONFIRM_CODE branches and
# the shown model are behaviour of write-code-driver.js, run by
# tests/skills/feature-3331-drivers-workflow-write-code.js (m, n, q-u and WCD-READ-2 left for it).

# ---------------------------------------------------------------------------
# o. SKILL.md does NOT contain "skip silently"; DOES contain "check skipped"
# ---------------------------------------------------------------------------
echo "=== o. SKILL.md: no 'skip silently', has 'check skipped' ==="
if require_file "$WRITE_CODE_SKILL"; then
    if has_fixed "skip silently" "$WRITE_CODE_SKILL"; then
        fail "SKILL.md must NOT contain 'skip silently'"
    else
        pass "SKILL.md correctly omits 'skip silently'"
    fi
    if has_fixed "check skipped" "$WRITE_CODE_SKILL"; then
        pass "SKILL.md contains 'check skipped'"
    else
        fail "SKILL.md missing 'check skipped'"
    fi
fi

# ---------------------------------------------------------------------------
# p. SSOT XOR: module-system guidance tokens must not appear in both nodejs.md and SKILL.md
# ---------------------------------------------------------------------------
echo "=== p. SSOT XOR: module-system guidance tokens ==="
if require_file "$NODEJS_RULES" && require_file "$WRITE_CODE_SKILL"; then
    for token in "module system" "CommonJS"; do
        if grep -F -- "$token" "$NODEJS_RULES" >/dev/null 2>&1; then
            # Token is canonical in nodejs.md — must NOT appear in SKILL.md
            if grep -F -- "$token" "$WRITE_CODE_SKILL" >/dev/null 2>&1; then
                fail "SSOT violation: '$token' is in nodejs.md (canonical) but also in SKILL.md (must not duplicate)"
            else
                pass "SSOT XOR ok: '$token' in nodejs.md, absent from SKILL.md"
            fi
        else
            pass "SSOT XOR skip: '$token' not in nodejs.md — no constraint on SKILL.md"
        fi
    done
fi

echo "=== v. the CONFIRM_CODE gate has real runtime coverage, not just static text ==="
# The ON/OFF/ERROR values the driver branches on come from read-session-facts, whose
# runtime output tests/bin/feature-2102-session-facts/values.sh pins.
RUNTIME_GATE_TEST="$REPO_ROOT/tests/bin/feature-2102-session-facts/values.sh"
if require_file "$RUNTIME_GATE_TEST"; then
    if has_fixed "GATE_CONFIRM_CODE" "$RUNTIME_GATE_TEST"; then
        pass "v. tests/bin/feature-2102-session-facts/values.sh pins GATE_CONFIRM_CODE's runtime ON/OFF/ERROR values — the CLI's behavior is exercised, not just this file's prose"
    else
        fail "v. tests/bin/feature-2102-session-facts/values.sh no longer pins GATE_CONFIRM_CODE — the runtime side of the CONFIRM_CODE gate has no coverage anywhere"
    fi
fi
