# tests/agents/feature-make-outline-plan/issue-3077-verdict-split.sh
# Sourced by tests/agents/feature-make-outline-plan.sh (Pattern A).
# Tests: agents/outline-reviewer.md, skills/make-outline-plan/SKILL.md
# Tags: outline, review, verdict, scope:issue-specific
# #3077 S10: MISSING_ALTERNATIVE is kept for a missing viable alternative only; every other
# outline non-approval (upstream copy, cramming, upstream-inconsistency, mandatory section,
# class members, count gap) moves to NEEDS_REVISION. Wording is free: the cases check where the
# two verdict words appear, never whole sentences.
# TL3 gap: whether a live reviewer picks the right verdict for a given concern.

_V3077_MA_RE='MISSING_ALTERNATIVE'
_V3077_NONALT_RE='cop(y|ied)|cram|upstream-inconsistency|Class member|count gap'

case_begin "verdict-split-outline-reviewer" "agents/outline-reviewer.md"
if [ ! -f "$LOCAL_REVIEWER_MD" ]; then
    fail "V3077-0" "LOCAL_REVIEWER_MD not found: $LOCAL_REVIEWER_MD"
else
    # V3077-1: the Verdict Format section offers all three verdicts.
    _v3077_vf="$(awk '/^## Verdict Format/{f=1;next} /^## /{f=0} f' "$LOCAL_REVIEWER_MD")"
    _v3077_got=""
    for _v3077_w in APPROVED MISSING_ALTERNATIVE NEEDS_REVISION; do
        printf '%s' "$_v3077_vf" | grep -qF "$_v3077_w" && _v3077_got="$_v3077_got $_v3077_w"
    done
    if [ "$_v3077_got" = " APPROVED MISSING_ALTERNATIVE NEEDS_REVISION" ]; then
        pass "V3077-1: ## Verdict Format names APPROVED, MISSING_ALTERNATIVE and NEEDS_REVISION"
    else
        fail "V3077-1" "## Verdict Format names only:$_v3077_got"
    fi

    # V3077-2: no line that names MISSING_ALTERNATIVE ties it to a non-alternative reason.
    _v3077_bad="$(grep -nE "$_V3077_MA_RE" "$LOCAL_REVIEWER_MD" | grep -E "$_V3077_NONALT_RE" | cut -d: -f1 | tr '\n' ' ')"
    if [ -z "$_v3077_bad" ]; then
        pass "V3077-2: no MISSING_ALTERNATIVE line names copy / cram / upstream-inconsistency / class members / count gap"
    else
        fail "V3077-2" "MISSING_ALTERNATIVE still tied to a non-alternative reason on line(s): $_v3077_bad"
    fi

    # V3077-3: NEEDS_REVISION lines carry the upstream-copy and the cramming reasons.
    _v3077_nr="$(grep -E 'NEEDS_REVISION' "$LOCAL_REVIEWER_MD")"
    _v3077_c="$(printf '%s' "$_v3077_nr" | grep -qiE 'cop(y|ied)' && printf yes || printf no)"
    _v3077_r="$(printf '%s' "$_v3077_nr" | grep -qiE 'cram|one paragraph|single paragraph' && printf yes || printf no)"
    if [ "$_v3077_c $_v3077_r" = "yes yes" ]; then
        pass "V3077-3: a NEEDS_REVISION line names upstream copy and one names cramming"
    else
        fail "V3077-3" "NEEDS_REVISION lines: copy=$_v3077_c cram=$_v3077_r"
    fi

    # V3077-4: the mandatory-section / class-members / count-gap checks never return MISSING_ALTERNATIVE.
    _v3077_blk="$(awk '/Mandatory sections/{f=1} f{print} f&&/count gap/{exit}' "$LOCAL_REVIEWER_MD")"
    if [ -z "$_v3077_blk" ]; then
        fail "V3077-4" "no 'Mandatory sections' ... 'count gap' block found in LOCAL_REVIEWER_MD"
    elif printf '%s' "$_v3077_blk" | grep -qF 'MISSING_ALTERNATIVE'; then
        fail "V3077-4" "the Mandatory sections .. count gap block still returns MISSING_ALTERNATIVE"
    else
        pass "V3077-4: the Mandatory sections .. count gap block does not use MISSING_ALTERNATIVE"
    fi

    # V3077-5: the upstream-inconsistency tag rule no longer maps to MISSING_ALTERNATIVE.
    _v3077_ui="$(grep -F '[upstream-inconsistency' "$LOCAL_REVIEWER_MD")"
    if [ -z "$_v3077_ui" ]; then
        fail "V3077-5" "no [upstream-inconsistency rule line in LOCAL_REVIEWER_MD"
    elif printf '%s' "$_v3077_ui" | grep -qF 'MISSING_ALTERNATIVE'; then
        fail "V3077-5" "an [upstream-inconsistency line still names MISSING_ALTERNATIVE"
    else
        pass "V3077-5: no [upstream-inconsistency line names MISSING_ALTERNATIVE"
    fi

    # V3077-6: Locked-direction variant coverage reads the whole intent constraint range.
    _v3077_ld="$(grep -F 'Locked-direction' "$LOCAL_REVIEWER_MD")"
    _v3077_miss=""
    for _v3077_w in Scope Constraints Non-goals 'Accepted Tradeoffs'; do
        printf '%s' "$_v3077_ld" | grep -qF "$_v3077_w" || _v3077_miss="$_v3077_miss [$_v3077_w]"
    done
    if [ -n "$_v3077_ld" ] && [ -z "$_v3077_miss" ]; then
        pass "V3077-6: Locked-direction line names Scope, Constraints, Non-goals and Accepted Tradeoffs"
    else
        fail "V3077-6" "Locked-direction line missing:${_v3077_miss:- (line absent)}"
    fi

    # V3077-7: the MISSING_ALTERNATIVE mentions are folded into one definition (8 lines before #3077).
    _v3077_n="$(grep -cE "$_V3077_MA_RE" "$LOCAL_REVIEWER_MD")"
    if [ "$_v3077_n" -ge 1 ] && [ "$_v3077_n" -le 4 ]; then
        pass "V3077-7: MISSING_ALTERNATIVE appears on $_v3077_n line(s) (1..4)"
    else
        fail "V3077-7" "MISSING_ALTERNATIVE appears on $_v3077_n line(s); want 1..4"
    fi

    # V3077-8: the consolidation shrinks the reviewer below its pre-#3077 98 lines.
    _v3077_lines="$(wc -l < "$LOCAL_REVIEWER_MD" | tr -d ' ')"
    if [ "$_v3077_lines" -lt 98 ]; then
        pass "V3077-8: LOCAL_REVIEWER_MD has $_v3077_lines lines (< 98)"
    else
        fail "V3077-8" "LOCAL_REVIEWER_MD has $_v3077_lines lines; want < 98"
    fi
fi
case_end

case_begin "verdict-split-make-outline-plan-skill" "skills/make-outline-plan/SKILL.md"
if [ ! -f "$LOCAL_SKILL_MD" ]; then
    fail "V3077-9" "LOCAL_SKILL_MD not found: $LOCAL_SKILL_MD"
else
    # V3077-9: MOP-5's NON_APPROVED_VERDICT parameter names both outline non-approvals.
    _v3077_p="$(grep -F 'NON_APPROVED_VERDICT=' "$LOCAL_SKILL_MD")"
    if printf '%s' "$_v3077_p" | grep -qF 'MISSING_ALTERNATIVE' && printf '%s' "$_v3077_p" | grep -qF 'NEEDS_REVISION'; then
        pass "V3077-9: NON_APPROVED_VERDICT= names MISSING_ALTERNATIVE and NEEDS_REVISION"
    else
        fail "V3077-9" "NON_APPROVED_VERDICT= line: ${_v3077_p:-(absent)}"
    fi

    # V3077-10: the exit-1 upstream-inconsistency pause no longer rides on MISSING_ALTERNATIVE.
    if grep -F '[upstream-inconsistency' "$LOCAL_SKILL_MD" | grep -qF 'MISSING_ALTERNATIVE'; then
        fail "V3077-10" "an [upstream-inconsistency line of LOCAL_SKILL_MD still names MISSING_ALTERNATIVE"
    else
        pass "V3077-10: no [upstream-inconsistency line of LOCAL_SKILL_MD names MISSING_ALTERNATIVE"
    fi
fi
case_end
