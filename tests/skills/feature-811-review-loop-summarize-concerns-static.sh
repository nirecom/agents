#!/usr/bin/env bash
# tests/skills/feature-811-review-loop-summarize-concerns-static.sh
# Tests: skills/_shared/cap-menu-dispatch.md, skills/make-outline-plan/SKILL.md, skills/make-detail-plan/SKILL.md
# Tags: feature, cap-menu, static-protocol, scope:issue-specific, pwsh-not-required
#
# Static grep checks for #811 protocol wiring: the summarize-concerns helper is
# invoked, LEDGER_FILE / RAW_FILE reach the cap-menu steps, the concern summary
# is exempted from the chat-output rules, and no new fenced block appears.
# L3 gap: whether the helper really fires in a live loop and its stdout reaches
# the conversation — checked at the WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh, category skill-orchestration.
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ERRORS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

# grep wrapper: fixed-string match, returns 0/1
has_fixed() {
    grep -F -- "$1" "$2" >/dev/null 2>&1
}

# grep wrapper: extended regex match, returns 0/1
has() {
    grep -E -- "$1" "$2" >/dev/null 2>&1
}

require_file() {
    if [ ! -f "$1" ]; then
        fail "missing required file: $1"
        return 1
    fi
    return 0
}

CAP_DISPATCH="$REPO_ROOT/skills/_shared/cap-menu-dispatch.md"
OUTLINE_SKILL="$REPO_ROOT/skills/make-outline-plan/SKILL.md"
DETAIL_SKILL="$REPO_ROOT/skills/make-detail-plan/SKILL.md"

# ---------------------------------------------------------------------------
# 1. cap-menu-dispatch.md step c.5 invocation exists
# ---------------------------------------------------------------------------
echo "=== 1. cap-menu-dispatch.md: step c.5 invokes review-loop-summarize-concerns ==="
if require_file "$CAP_DISPATCH"; then
    if has_fixed "review-loop-summarize-concerns" "$CAP_DISPATCH"; then
        pass "cap-menu-dispatch.md references review-loop-summarize-concerns"
    else
        fail "cap-menu-dispatch.md missing review-loop-summarize-concerns reference"
    fi
    if has_fixed "c.5" "$CAP_DISPATCH"; then
        pass "cap-menu-dispatch.md references step c.5"
    else
        fail "cap-menu-dispatch.md missing step c.5 anchor"
    fi
fi

# ---------------------------------------------------------------------------
# 2. cap-menu-dispatch.md Parameters table includes LEDGER_FILE row
# ---------------------------------------------------------------------------
echo "=== 2. cap-menu-dispatch.md: Parameters table LEDGER_FILE row ==="
if require_file "$CAP_DISPATCH"; then
    if has_fixed "LEDGER_FILE" "$CAP_DISPATCH"; then
        pass "cap-menu-dispatch.md contains LEDGER_FILE"
    else
        fail "cap-menu-dispatch.md missing LEDGER_FILE"
    fi
    if has_fixed "concern-ledger" "$CAP_DISPATCH"; then
        pass "cap-menu-dispatch.md contains 'concern-ledger' token"
    else
        fail "cap-menu-dispatch.md missing 'concern-ledger' token"
    fi
fi

# ---------------------------------------------------------------------------
# 3. The RAW_FILE round is read, not computed. "ROUND_NUMBER minus one" was an
#    inference about a counter the reader does not own; the loop that owns it
#    now states the answer — last-round.txt at a terminal, round-number.txt
#    while the loop continues (#2068).
# ---------------------------------------------------------------------------
echo "=== 3. cap-menu-dispatch.md: RAW_FILE row names the file that holds the round ==="
if require_file "$CAP_DISPATCH"; then
    if has 'RAW_FILE.*(last-round|round-number)' "$CAP_DISPATCH"; then
        pass "cap-menu-dispatch.md RAW_FILE row reads the round from last-round/round-number"
    else
        fail "RAW_FILE row must read the round from last-round.txt / round-number.txt"
    fi
    if has_fixed "round_number-1" "$CAP_DISPATCH"; then
        fail "cap-menu-dispatch.md still computes round_number-1 — a second opinion on the round"
    else
        pass "cap-menu-dispatch.md no longer computes round_number-1"
    fi
fi

# ---------------------------------------------------------------------------
# 4-7. #3275: the wrapper's post-round runs review-loop-summarize-concerns with
#    the ledger and the RAW file it just wrote (tests/bin/feature-3275-post-round.sh),
#    and bin/codex-review-loop-next-action shows the summary. Both planner skills
#    (CPR-ORTH) therefore only point at the CLI: no own summarize invocation and
#    no "round minus one" arithmetic left to read the wrong round's raw file.
# ---------------------------------------------------------------------------
for PAIR in "make-outline-plan|$OUTLINE_SKILL" "make-detail-plan|$DETAIL_SKILL"; do
    SK="${PAIR%%|*}"
    SK_FILE="${PAIR#*|}"
    echo "=== 4-7. $SK/SKILL.md: exit branches point at codex-review-loop-next-action ==="
    if require_file "$SK_FILE"; then
        if has_fixed "codex-review-loop-next-action" "$SK_FILE"; then
            pass "$SK points at codex-review-loop-next-action"
        else
            fail "$SK missing the codex-review-loop-next-action pointer"
        fi
        if has_fixed "review-loop-summarize-concerns --budget-remaining" "$SK_FILE"; then
            fail "$SK still invokes review-loop-summarize-concerns itself — the wrapper owns it"
        else
            pass "$SK no longer invokes review-loop-summarize-concerns itself"
        fi
        if has_fixed "round_number-1" "$SK_FILE"; then
            fail "$SK still computes round_number-1 — the reader must not second-guess the counter"
        else
            pass "$SK no longer computes round_number-1"
        fi
    fi
done

# ---------------------------------------------------------------------------
# 8. MOP-6 Rules exemption bullet — (d) bullet + 'concern summary' within
#    5 lines after the existing (c) bullet
# ---------------------------------------------------------------------------
echo "=== 8. make-outline-plan/SKILL.md: MOP-6 Rules (d) exemption bullet ==="
if require_file "$OUTLINE_SKILL"; then
    # 5-line window after the first '(c)' occurrence in the file
    WIN=$(awk '/\(c\)/{found=1; count=0} found && count<=5 {print; count++}' "$OUTLINE_SKILL")
    if echo "$WIN" | grep -F -q -- "(d)" && echo "$WIN" | grep -F -q -- "concern summary"; then
        pass "MOP-6 Rules contains (d) bullet + 'concern summary' within 5 lines after (c)"
    else
        fail "MOP-6 Rules missing (d) bullet or 'concern summary' within 5-line window after (c)"
    fi
fi

# ---------------------------------------------------------------------------
# 9. MDP-6 Rules exemption bullet — (d) bullet + 'concern summary' within
#    5 lines after the existing (c) bullet
# ---------------------------------------------------------------------------
echo "=== 9. make-detail-plan/SKILL.md: MDP-6 Rules (d) exemption bullet ==="
if require_file "$DETAIL_SKILL"; then
    WIN=$(awk '/\(c\)/{found=1; count=0} found && count<=5 {print; count++}' "$DETAIL_SKILL")
    if echo "$WIN" | grep -F -q -- "(d)" && echo "$WIN" | grep -F -q -- "concern summary"; then
        pass "MDP-6 Rules contains (d) bullet + 'concern summary' within 5 lines after (c)"
    else
        fail "MDP-6 Rules missing (d) bullet or 'concern summary' within 5-line window after (c)"
    fi
fi

# ---------------------------------------------------------------------------
# 10. No new 3+ line fenced code block introduced in cap-menu-dispatch.md
#     (count of lines starting with ``` must be <= 2; i.e. <= 1 fence pair)
# ---------------------------------------------------------------------------
echo "=== 10. cap-menu-dispatch.md: no new 3+ line fenced code block ==="
if require_file "$CAP_DISPATCH"; then
    FENCE_COUNT=$(grep -c '^```' "$CAP_DISPATCH" || true)
    if [ "$FENCE_COUNT" -le 2 ]; then
        pass "cap-menu-dispatch.md has $FENCE_COUNT fence line(s) (<= 2)"
    else
        fail "cap-menu-dispatch.md has $FENCE_COUNT fence lines (> 2 — new 3+ line code block introduced)"
    fi
fi

# ---------------------------------------------------------------------------
echo
if [ "$ERRORS" -eq 0 ]; then
    echo "All static checks passed."
    exit 0
else
    echo "$ERRORS check(s) failed."
    exit 1
fi
