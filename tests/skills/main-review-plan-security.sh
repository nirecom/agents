#!/usr/bin/env bash
# Tests: skills/review-plan-security/SKILL.md, bin/codex-review-loop-next-action
# Tags: frontmatter, tests, security, plan, review, scope:common, test-lang-exception:text-only
# Structural tests for skills/review-plan-security/SKILL.md frontmatter and the exit routing printed by bin/codex-review-loop-next-action
set -euo pipefail

# TL3 gap (cases 13-18, #2154). Verified here: the CLI's exit-branch routing is bound to step ROLES
# (RPS-3 Triage, RPS-4 Present, RPS-5 Summary).
# NOT verifiable at any available layer: that the orchestrator's natural-language
# execution of RPS-3 actually suppresses a rejected concern from RPS-4's output
# while retaining a sanctioned one — only a real review round shows that.
# Closest-to-action mitigation: on the first post-merge run returning exit 1/2/6,
# compare the presented concerns against RPS-3's recorded dispositions — the
# mitigation review-tests' RT-4 took (b405063f), production-clean since.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$SCRIPT_CHECKOUT_ROOT"
PASS=0
FAIL=0
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate
pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

SKILL="$ROOT/skills/review-plan-security/SKILL.md"

echo "=== review-plan-security skill structural tests ==="

case_begin "skill-file-exists" "skills/review-plan-security/SKILL.md"
# --- Normal case 1: SKILL.md exists ---
if [ -f "$SKILL" ]; then
    pass "SKILL.md exists"
else
    fail "SKILL.md does not exist"
fi
case_end

# Step roles named by the routing assertions below.
PRESENT_LABEL="RPS-4"
SUMMARY_LABEL="RPS-5"

# exit_line <N> — the instruction the model reads for exit N: bin/codex-review-loop-next-action
# (--format security-plan --stage review-plan-security --exit N --control-dir D) prints
# ACTION/NEXT_HINT lines, joined onto one line.
NA_TMP="$(make_tmp)"
mkdir -p "$NA_TMP/ctl"
exit_line() {
    local cli=""
    if [ -f "$ROOT/bin/codex-review-loop-next-action" ]; then
        cli="$(cd "$NA_TMP" && run_with_timeout 30 node "$ROOT/bin/codex-review-loop-next-action" \
            --format security-plan --stage review-plan-security --exit "$1" --control-dir "$NA_TMP/ctl" 2>/dev/null \
            | tr '\n' ' ' || true)"
    fi
    printf '%s' "$cli"
}

case_begin "exit-1-2-6-routing-to-triage" "bin/codex-review-loop-next-action"
# --- Normal case 13 (#2154): every non-APPROVED producer branch routes to the
# Triage step RPS-3, and none of them jumps straight to the Present step RPS-4.
for code in 1 2 6; do
    line="$(exit_line "$code")"
    if [ -z "$line" ]; then
        fail "13: no exit $code branch output from the next-action CLI"
    elif ! printf '%s' "$line" | grep -qF 'RPS-3'; then
        fail "13: exit $code branch does not route to RPS-3 (Triage) — line: $line"
    elif printf '%s' "$line" | grep -qF "$PRESENT_LABEL"; then
        fail "13: exit $code branch reaches the Present step $PRESENT_LABEL directly — line: $line"
    else
        pass "13: exit $code branch routes to RPS-3 (Triage) and not to Present"
    fi
done
case_end

# --- Setup for cases 13b/13d/13c: resolve the exit 3 branch line ---
line3="$(exit_line 3)"

case_begin "exit-3-needs-revision-triage" "bin/codex-review-loop-next-action"
# --- Normal case 13b (#2154): the exit 3 fallback-agent path is symmetric ---
if [ -z "$line3" ]; then
    fail "13b: no exit 3 branch output from the next-action CLI"
elif ! printf '%s' "$line3" | grep -qF 'NEEDS_REVISION'; then
    fail "13b: exit 3 branch does not name the fallback NEEDS_REVISION verdict — line: $line3"
elif ! printf '%s' "$line3" | grep -qF 'RPS-3'; then
    fail "13b: exit 3 fallback NEEDS_REVISION does not route to RPS-3 (Triage) — line: $line3"
else
    pass "13b: exit 3 fallback NEEDS_REVISION verdict routes to RPS-3 (Triage)"
fi
case_end

case_begin "exit-3-model-resolve" "bin/codex-review-loop-next-action"
# --- Normal case 13d (#2100 Step 5): the exit 3 plan-security-reviewer launch
# passes the model from resolve-role-model --role reviewer.
if [ -z "$line3" ]; then
    fail "13d: no exit 3 branch output from the next-action CLI"
elif ! printf '%s' "$line3" | grep -qF 'plan-security-reviewer'; then
    fail "13d: exit 3 branch does not launch plan-security-reviewer — line: $line3"
elif ! printf '%s' "$line3" | grep -qF 'resolve-role-model'; then
    fail "13d: plan-security-reviewer launch does not resolve its model via resolve-role-model — line: $line3"
elif ! printf '%s' "$line3" | grep -qE -- '--role reviewer([^-a-z]|$)'; then
    fail "13d: plan-security-reviewer launch does not use --role reviewer — line: $line3"
elif ! printf '%s' "$line3" | grep -qE 'model[=:]'; then
    fail "13d: plan-security-reviewer launch does not pass a model: parameter — line: $line3"
else
    pass "13d: plan-security-reviewer launch passes model= from resolve-role-model --role reviewer"
fi
case_end

# Shared by 13c/14/14b: succeeds when TEXT ROUTES into Triage (RPS-3) or Present.
# An explicit skip statement ("skips RPS-3") is not routing, so it is removed before
# the label ban; a negated skip ("does not skip RPS-3") is routing and fails fast.
enters_triage_or_present() {
    local text="$1" labels="RPS-3|$PRESENT_LABEL" stripped
    if printf '%s\n' "$text" | grep -qE "(not|never|n't)[[:space:]]+skip"; then
        return 0
    fi
    stripped="$(printf '%s\n' "$text" | sed -E "s/(^|[^[:alnum:]])[Ss]kip(s|ped|ping)?[[:space:]]+($labels)([^0-9]|\$)/\1\4/g")"
    printf '%s\n' "$stripped" | grep -qE "$labels"
}

case_begin "exit-3-approved-routing" "bin/codex-review-loop-next-action"
# --- Normal case 13c (#2154, CPR-ORTH with case 14): the exit 3 fallback path's
# APPROVED verdict must reach RPS-5 (Summary) and touch neither RPS-3 nor RPS-4.
if [ -z "$line3" ]; then
    fail "13c: no exit 3 branch output from the next-action CLI"
else
    appr3="$(printf '%s' "$line3" | awk '{ i=index($0,"APPROVED"); if(i==0) exit; s=substr($0,i); j=index(s,"NEEDS_REVISION"); if(j>0) s=substr(s,1,j-1); print s }')"
    if [ -z "$appr3" ]; then
        fail "13c: exit 3 branch states no APPROVED verdict for the fallback agent — line: $line3"
    elif ! printf '%s' "$appr3" | grep -qF "$SUMMARY_LABEL"; then
        fail "13c: exit 3 fallback APPROVED does not route to $SUMMARY_LABEL (Summary) — clause: $appr3"
    elif enters_triage_or_present "$appr3"; then
        fail "13c: exit 3 fallback APPROVED (no concerns) must not enter Triage or Present — clause: $appr3"
    else
        pass "13c: exit 3 fallback APPROVED verdict routes to $SUMMARY_LABEL (Summary) only"
    fi
fi
case_end

# --- Setup for case 14: resolve the exit 0 branch line ---
line0="$(exit_line 0)"

case_begin "exit-0-approved-routing" "bin/codex-review-loop-next-action"
# --- Normal case 14 (#2154): APPROVED (exit 0) skips triage and goes to Summary.
if [ -z "$line0" ]; then
    fail "14: no exit 0 branch output from the next-action CLI"
elif ! printf '%s' "$line0" | grep -qF "$SUMMARY_LABEL"; then
    fail "14: exit 0 branch does not route to the Summary step $SUMMARY_LABEL — line: $line0"
elif enters_triage_or_present "$line0"; then
    fail "14: exit 0 (no concerns) must not enter Triage or the Present step $PRESENT_LABEL — line: $line0"
else
    pass "14: exit 0 APPROVED branch routes to the Summary step $SUMMARY_LABEL only"
fi
case_end

case_begin "enters-triage-predicate-table" "bin/codex-review-loop-next-action"
# --- Adversarial 14b: the predicate itself must separate routing from a skip statement.
while IFS='|' read -r name input want; do
    [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
    name="${name//[[:space:]]/}"
    want="${want//[[:space:]]/}"
    input="${input# }"
    input="${input% }"
    got="clean"
    if enters_triage_or_present "$input"; then got="enters"; fi
    if [[ "$got" == "$want" ]]; then
        pass "14b/$name: '$input' -> $got"
    else
        fail "14b/$name: '$input' -> want=$want got=$got"
    fi
done <<'TABLE'
arrow-to-triage | - exit 0 APPROVED → RPS-3 | enters
arrow-to-present | - exit 0 → RPS-4 | enters
summary-then-present-via-triage | - exit 0 APPROVED → RPS-5; present via RPS-3 | enters
negated-skip-is-routing | - exit 0 does not skip RPS-3 | enters
skip-then-route-to-present | - exit 0 skips RPS-3 → RPS-4 | enters
summary-only | - exit 0 APPROVED → RPS-5 (no RISK items). | clean
explicit-skip-statement | - exit 0 carries no concerns and skips RPS-3. | clean
TABLE
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
