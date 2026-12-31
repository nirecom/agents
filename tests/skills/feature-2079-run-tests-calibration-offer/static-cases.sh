#!/usr/bin/env bash
# tests/skills/feature-2079-run-tests-calibration-offer/static-cases.sh — P10, P11.
# SKILL.md names the calibration offer at RNT-6 and the driver carries it; the allow list
# auto-approves the read-only probe and the one-effect mark, never answer.

# line_of <fixed-string> — first line number in SKILL.md holding it, or 0.
line_of() { local n; n="$(grep -nF -- "$1" "$SKILL_MD" 2>/dev/null | head -n 1 | cut -d: -f1)"; printf '%s' "${n:-0}"; }

case_begin "skill-md-calibration-offer" "skills/run-tests/SKILL.md"

# ── P10 SKILL.md RNT-6 wording, frontmatter and size ────────────────────────
ck "P10 frontmatter line 4 adds AskUserQuestion" "tools: Bash, Write, AskUserQuestion" "$(sed -n 4p "$SKILL_MD")"
_rnt6="$(grep -m 1 '^RNT-6\. ' "$SKILL_MD")"
case "$_rnt6" in *calibration*'metadata.source=run-tests.calibrate'*'calibrate now'*'not now'*) pass "P10 RNT-6 names the offer, its dialog id and both answers" ;; *) fail "P10 RNT-6 does not name the calibration offer" "$_rnt6" ;; esac
# #3331: the driver takes the offer; the RUN= order (PAUSE, background calibrate, RESUME) is pinned
# behaviourally in tests/skills/feature-3331-drivers-workflow-run-tests.js.
CAL_DRIVER_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/run-tests-driver/dispatch.js"
_drv="$( [ -f "$CAL_DRIVER_JS" ] && cat "$CAL_DRIVER_JS")"
_missing=""
for _frag in 'probe-calibration.sh' 'mark-calibration-asked.sh' 'answer-calibration.sh' 'run-tests.calibrate' \
    'Calibrate now' 'Not now' '[for=run_tests] run-tests calibration' \
    'calibrating max lanes per host' 'run_in_background' 'run-tests calibration done' \
    'os_match' 'never calibrate again'; do
    case "$_drv" in *"$_frag"*) ;; *) _missing="${_missing} [$_frag]" ;; esac
done
ck "P10 the driver carries every calibration instruction" "" "$_missing"
grep -qxF -- '- Calibrate only after an explicit "calibrate now" answer.' "$SKILL_MD" \
    && pass "P10 Rules line names the only launch path" || fail "P10 Rules line missing"
_rules="$(grep -n '^## Rules' "$SKILL_MD" | head -n 1 | cut -d: -f1)"
_launch="$(line_of 'Calibrate only after an explicit')"
[ -n "$_rules" ] && [ "$_launch" -gt "$_rules" ] && pass "P10 the launch rule is under ## Rules" || fail "P10 the launch rule is not under ## Rules"
ck "P10 no code fences in SKILL.md" "0" "$(grep -c '^[[:space:]]*```' "$SKILL_MD" || true)"
_lines="$(wc -l < "$SKILL_MD" | tr -d ' ')"
[ "$_lines" -le 100 ] && pass "P10 SKILL.md is at most 100 lines ($_lines)" || fail "P10 SKILL.md exceeds 100 lines" "lines=$_lines"
case_ran P10

# ── AC5 (#2687) the never-ask choice is gone from the skill ─────────────────
ck "AC5 SKILL.md has no 'never ask again'" "0" "$(grep -ci 'never ask again' "$SKILL_MD" || true)"
ck "AC5 SKILL.md never runs the never-ask verb" "0" "$(grep -c 'answer-calibration.sh" never-ask' "$SKILL_MD" || true)"
# The driver now owns the question: no never-ask verb and no 'never ask again' choice there either.
ck "AC5 the driver exists" "yes" "$( [ -f "$CAL_DRIVER_JS" ] && echo yes || echo no)"
ck "AC5 the driver has no 'never ask again' / never-ask" "0" "$(printf '%s' "$_drv" | grep -ciE 'never ask again|never-ask' || true)"
case_ran AC5

# ── ES2 (#2687) the wait message names the estimate (the driver's hint, shown before the launch) ─
case "$_drv" in
    *'calibrating max lanes per host'*) pass "ES2 the driver carries the wait message" ;;
    *) fail "ES2 the driver lacks the wait message" ;;
esac
case "$_drv" in
    *estimate*) pass "ES2 the driver reads the probe's estimate for the wait message" ;;
    *) fail "ES2 the driver never names the probe's estimate" ;;
esac
case_ran ES2

# ── CL1 (#2731 R5) notice= is conveyed in CONV_LANG; commands and paths stay verbatim ─
# The driver prints the notice, so the CONV_LANG / verbatim rule travels with it.
for _frag in CONV_LANG verbatim notice; do
    case "$_drv" in *"$_frag"*) pass "CL1 the driver's notice handling names $_frag" ;; *) fail "CL1 the driver lacks $_frag" ;; esac
done
# Without anyone to answer (claude -p) the driver shows the notice, asks nothing and writes no record.
for _frag in 'nobodyAnswers()' 'write no record of it'; do
    case "$_drv" in *"$_frag"*) pass "CL1 the non-interactive fallback carries $_frag" ;; *) fail "CL1 the non-interactive fallback lacks $_frag" ;; esac
done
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
