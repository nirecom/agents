#!/usr/bin/env bash
# tests/skills/feature-2079-run-tests-calibration-offer/static-cases.sh — P10, P11.
# SKILL.md carries RNT-6a between RNT-6 and RNT-7 in the planned order; the allow list
# auto-approves the read-only probe and the one-effect mark, never answer.

# line_of <fixed-string> — first line number in SKILL.md holding it, or 0.
line_of() { local n; n="$(grep -nF -- "$1" "$SKILL_MD" 2>/dev/null | head -n 1 | cut -d: -f1)"; printf '%s' "${n:-0}"; }

case_begin "skill-md-calibration-offer" "skills/run-tests/SKILL.md"

# ── P10 SKILL.md RNT-6a wording, order, frontmatter and size ────────────────
ck "P10 frontmatter line 4 adds AskUserQuestion" "tools: Bash, Write, AskUserQuestion" "$(sed -n 4p "$SKILL_MD")"
_l6="$(grep -n '^RNT-6\. ' "$SKILL_MD" | head -n 1 | cut -d: -f1)"
_l6a="$(grep -n '^RNT-6a\. \*\*Calibration offer\.\*\*' "$SKILL_MD" | head -n 1 | cut -d: -f1)"
_l7="$(grep -n '^RNT-7\. ' "$SKILL_MD" | head -n 1 | cut -d: -f1)"
if [ -n "$_l6" ] && [ -n "$_l6a" ] && [ -n "$_l7" ] && [ "$_l6" -lt "$_l6a" ] && [ "$_l6a" -lt "$_l7" ]; then
    pass "P10 RNT-6a sits between RNT-6 and RNT-7"
else
    fail "P10 RNT-6a missing or out of place" "RNT-6=${_l6:-none} RNT-6a=${_l6a:-none} RNT-7=${_l7:-none}"
fi
# #3275: RNT-6a's branches moved into calibration-driver.js; RNT-6a keeps the pointer. The branch
# order (PAUSE, background calibrate, RESUME) is the driver's RUN= order, pinned behaviourally in
# tests/skills/feature-3275-run-tests-scripts.js; here each instruction is pinned to the driver text.
_rnt6a="$( [ -n "$_l6a" ] && [ -n "$_l7" ] && sed -n "${_l6a},$((_l7 - 1))p" "$SKILL_MD")"
case "$_rnt6a" in *'skills/run-tests/scripts/calibration-driver.js'*) pass "P10 RNT-6a points at calibration-driver.js" ;; *) fail "P10 RNT-6a does not name skills/run-tests/scripts/calibration-driver.js" ;; esac
CAL_DRIVER_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/calibration-driver.js"
_drv="$( [ -f "$CAL_DRIVER_JS" ] && cat "$CAL_DRIVER_JS")"
_missing=""
for _frag in 'probe-calibration.sh' 'mark-calibration-asked.sh' 'answer-calibration.sh' 'run-tests.calibrate' \
    'calibrate now' 'not now' 'WORKFLOW_NEXT_STEP_PAUSE: [for=run_tests] run-tests calibration' \
    'Calibrating max lanes per host' 'run_in_background' 'WORKFLOW_NEXT_STEP_RESUME: run-tests calibration done' \
    'os_match' 'never retry'; do
    case "$_drv" in *"$_frag"*) ;; *) _missing="${_missing} [$_frag]" ;; esac
done
ck "P10 calibration-driver.js carries every RNT-6a instruction" "" "$_missing"
grep -qxF -- '- Launch calibration only from RNT-6a after an explicit "calibrate now" answer; tests/run-all.sh never starts it.' "$SKILL_MD" \
    && pass "P10 Rules line names the only launch path" || fail "P10 Rules line missing"
_rules="$(grep -n '^## Rules' "$SKILL_MD" | head -n 1 | cut -d: -f1)"
_launch="$(line_of 'Launch calibration only from RNT-6a')"
[ -n "$_rules" ] && [ "$_launch" -gt "$_rules" ] && pass "P10 the launch rule is under ## Rules" || fail "P10 the launch rule is not under ## Rules"
ck "P10 no code fences in SKILL.md" "0" "$(grep -c '^[[:space:]]*```' "$SKILL_MD" || true)"
_lines="$(wc -l < "$SKILL_MD" | tr -d ' ')"
[ "$_lines" -le 100 ] && pass "P10 SKILL.md is at most 100 lines ($_lines)" || fail "P10 SKILL.md exceeds 100 lines" "lines=$_lines"
case_ran P10

# ── AC5 (#2687) the never-ask choice is gone from the skill ─────────────────
ck "AC5 SKILL.md has no 'never ask again'" "0" "$(grep -ci 'never ask again' "$SKILL_MD" || true)"
ck "AC5 SKILL.md never runs the never-ask verb" "0" "$(grep -c 'answer-calibration.sh" never-ask' "$SKILL_MD" || true)"
# The driver now owns the question: no never-ask verb and no 'never ask again' choice there either.
ck "AC5 calibration-driver.js exists" "yes" "$( [ -f "$CAL_DRIVER_JS" ] && echo yes || echo no)"
ck "AC5 calibration-driver.js has no 'never ask again' / never-ask" "0" "$(printf '%s' "$_drv" | grep -ciE 'never ask again|never-ask' || true)"
case_ran AC5

# ── ES2 (#2687) the wait message names the estimate (the driver's hint, shown before the launch) ─
case "$_drv" in
    *'Calibrating max lanes per host'*) pass "ES2 the driver carries the wait message" ;;
    *) fail "ES2 the driver lacks the wait message" ;;
esac
case "$_drv" in
    *estimate*) pass "ES2 the driver reads the probe's estimate for the wait message" ;;
    *) fail "ES2 the driver never names the probe's estimate" ;;
esac
case_ran ES2

# ── CL1 (#2731 R5) notice= is conveyed in CONV_LANG; commands and paths stay verbatim ─
# The notice now travels in the driver's hint, so the CONV_LANG / verbatim rule travels with it.
for _frag in CONV_LANG verbatim notice; do
    case "$_drv" in *"$_frag"*) pass "CL1 the driver's notice handling names $_frag" ;; *) fail "CL1 the driver lacks $_frag" ;; esac
done
# The non-interactive fallback (no AskUserQuestion: claude -p, /loop, subagents) writes no record.
case "$_rnt6a$_drv" in
    *'claude -p'*) pass "CL1 the non-interactive fallback is still named (RNT-6a or driver)" ;;
    *) fail "CL1 the non-interactive fallback (claude -p, /loop, subagents) is gone" ;;
esac
ck "CL1 old wording 'show \`notice=\` verbatim' is retired" "0" "$(grep -c 'show `notice=` verbatim' "$SKILL_MD" || true)"
case_ran CL1

case_end

case_begin "allow-list-probe-and-mark-only" "install/settings-allow-commands.txt"

# ── P11 probe and mark are auto-approved; answer is not ─────────────────────
grep -qxF 'skills/run-tests/scripts/probe-calibration.sh' "$ALLOW_TXT" \
    && pass "P11 probe-calibration.sh is on the allow list" || fail "P11 probe-calibration.sh missing from the allow list"
grep -qxF 'skills/run-tests/scripts/mark-calibration-asked.sh' "$ALLOW_TXT" \
    && pass "P11 mark-calibration-asked.sh is on the allow list" || fail "P11 mark-calibration-asked.sh missing from the allow list"
ck "P11 answer-calibration.sh is not on the allow list" "0" "$(grep -c 'answer-calibration' "$ALLOW_TXT" || true)"
ck "P11 bin/test-lanes-status.sh entry is unchanged" "1" "$(grep -cxF 'bin/test-lanes-status.sh' "$ALLOW_TXT" || true)"
case_ran P11

case_end

grp_done static-cases.sh
