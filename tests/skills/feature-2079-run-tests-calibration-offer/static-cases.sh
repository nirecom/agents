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
# Each instruction appears once, in this order, inside RNT-6a (between RNT-6a and RNT-7).
_prev="${_l6a:-0}"; _order_bad=""
for _frag in \
    'skills/run-tests/scripts/probe-calibration.sh" --cwd <cwd> --session <sid>` and read `decision=`' \
    '`none` -> go to RNT-7.' \
    'when AskUserQuestion is unavailable (non-interactive: `claude -p`, `/loop`, subagents) -> ' \
    'skills/run-tests/scripts/mark-calibration-asked.sh" --session <sid>`; if it fails or prints `first=no`, treat as `notice`.' \
    'calibrate now (long-running) / not now' \
    'skills/run-tests/scripts/answer-calibration.sh" defer --cwd <cwd> --session <sid>`, then go to RNT-7.' \
    'echo "<<WORKFLOW_NEXT_STEP_PAUSE: [for=run_tests] run-tests calibration>>"' \
    'Calibrating max lanes per host' \
    'skills/run-tests/scripts/answer-calibration.sh" calibrate --cwd <cwd> --session <sid>` with Bash `run_in_background`' \
    'echo "<<WORKFLOW_NEXT_STEP_RESUME: run-tests calibration done>>"' \
    're-run the probe and read `source=`, `max_lanes=`, `os_match=`; the exit code alone never proves the new value applies.' \
    '`source=measured` with `os_match=yes` -> say the run uses the measured `max_lanes=`, then go to RNT-7 with the payload unchanged.' \
    'never retry, and go to RNT-7 with the payload unchanged.'; do
    _n="$(line_of "$_frag")"
    if [ "$_n" -le "$_prev" ] || [ -z "$_l7" ] || [ "$_n" -ge "$_l7" ]; then _order_bad="${_order_bad} [$_frag]"; fi
    _prev="$_n"
done
ck "P10 RNT-6a instructions present and in order" "" "$_order_bad"
ck "P10 mark runs before the question (mark line < ask line)" "yes" \
    "$( [ "$(line_of 'mark-calibration-asked.sh')" -gt 0 ] && [ "$(line_of 'mark-calibration-asked.sh')" -le "$(line_of 'calibrate now (long-running) / not now')" ] && echo yes || echo no)"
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
_q="$(line_of 'calibrate now (long-running) / not now')"
ck "AC5 the question line offers no third 'never' choice" "present/0" \
    "$([ "${_q:-0}" -gt 0 ] && echo present || echo absent)/$(sed -n "${_q:-0}p" "$SKILL_MD" 2>/dev/null | grep -ci 'never' || true)"
case_ran AC5

# ── ES2 (#2687) the wait message names the estimate and is shown before the launch ─
_w="$(line_of 'Calibrating max lanes per host')"
_wl="$(sed -n "${_w:-0}p" "$SKILL_MD" 2>/dev/null)"
case "$_wl" in
    *'in the conversation language'*'(about <estimate> min)'*'please wait'*'omit the parenthesized estimate'*) pass "ES2 wait message carries the estimate placeholder and the waiting text" ;;
    *) fail "ES2 wait message wording" "line=$(printf '%q' "$_wl")" ;;
esac
ck "ES2 RNT-6a names the probe's estimate= (empty -> the estimate part is omitted)" "yes" \
    "$( [ -n "$_l6a" ] && [ -n "$_l7" ] && sed -n "${_l6a},${_l7}p" "$SKILL_MD" | grep -qF '`estimate=`' && echo yes || echo no)"
_pause="$(line_of 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: [for=run_tests] run-tests calibration>>"')"
_cal="$(line_of 'answer-calibration.sh" calibrate')"
ck "ES2 wait message sits after PAUSE and before the calibrate launch" "yes" \
    "$( [ "${_w:-0}" -gt "${_pause:-0}" ] && [ "${_pause:-0}" -gt 0 ] && [ "${_w:-0}" -lt "${_cal:-0}" ] && echo yes || echo no)"
case_ran ES2

# ── CL1 (#2731 R5) notice= is conveyed in CONV_LANG; commands and paths stay verbatim ─
# Both RNT-6a lines that surface notice= (non-interactive fallback, pre-question) change.
_nl="$(sed -n "$(line_of 'when AskUserQuestion is unavailable (non-interactive: `claude -p`, `/loop`, subagents) -> ')p" "$SKILL_MD" 2>/dev/null)"
_ql="$(sed -n "$(line_of 'calibrate now (long-running) / not now')p" "$SKILL_MD" 2>/dev/null)"
for _pair in "fallback|$_nl" "question|$_ql"; do
    _tag="${_pair%%|*}"; _ln="${_pair#*|}"
    case "$_ln" in
        *'`notice=`'*CONV_LANG*|*CONV_LANG*'`notice=`'*) pass "CL1 $_tag line conveys notice= in CONV_LANG" ;;
        *) fail "CL1 $_tag line does not convey notice= in CONV_LANG" "line=$(printf '%q' "$_ln")" ;;
    esac
    case "$_ln" in
        *verbatim*) pass "CL1 $_tag line keeps commands and paths verbatim" ;;
        *) fail "CL1 $_tag line drops the verbatim rule for commands and paths" "line=$(printf '%q' "$_ln")" ;;
    esac
done
case "$_nl" in
    *'write no record, go to RNT-7.'*) pass "CL1 fallback line still writes no record and goes to RNT-7" ;;
    *) fail "CL1 fallback line lost 'write no record, go to RNT-7.'" "line=$(printf '%q' "$_nl")" ;;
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
