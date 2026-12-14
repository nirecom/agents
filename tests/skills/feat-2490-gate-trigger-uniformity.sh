#!/usr/bin/env bash
# tests/skills/feat-2490-gate-trigger-uniformity.sh
# Tests: skills/_shared/confirm-plan.md, skills/clarify-intent/SKILL.md, skills/make-outline-plan/SKILL.md, skills/make-detail-plan/SKILL.md, skills/write-code/SKILL.md, skills/update-docs/SKILL.md, skills/worktree-start/SKILL.md
# Tags: tl2, static, confirm-gate, skill-prompt, scope:issue-specific, pwsh-not-required, gate-duty, presentation-receipt
# #2490 (c): the gate sections share one trigger line and no longer probe bin/confirm-off.

# TL3 gap (what this test does NOT catch): whether a live model actually runs
# next-step --gate at the trigger line and obeys GATE_ACTION instead of guessing.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight, bin/check-verification-gate.sh
# category: skill-orchestration.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Worktree copies (LOCAL_SKILL_MD semantics): the state under test, never ~/.claude.
SK="$SCRIPT_CHECKOUT_ROOT/skills"
CPA="$SK/_shared/confirm-plan.md"
CI="$SK/clarify-intent/SKILL.md"; MOP="$SK/make-outline-plan/SKILL.md"; MDP="$SK/make-detail-plan/SKILL.md"
WCD="$SK/write-code/SKILL.md"; UD="$SK/update-docs/SKILL.md"; WS="$SK/worktree-start/SKILL.md"
TRIGGER='Gate check: apply skills/_shared/confirm-plan.md CPA-3 — run next-step --gate and follow GATE_ACTION.'

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }
count_fixed() { grep -cF -- "$1" "$2" 2>/dev/null || true; }

# section <file> <ID>: from the first line whose head (after blanks, ** or #) is
# "<ID>." / "<ID>:" / "<ID> ", up to (not including) the next step-ID line or "## ".
# Each awk fragment stays on one line so check-case-markers can split cases safely.
AWK_HEAD='function head(s) { sub(/^[[:space:]]*/, "", s); sub(/^\*\*/, "", s); sub(/^#+[[:space:]]*/, "", s); return s }'
AWK_ISID='function is_id(s) { return s ~ /^[A-Z]+-[0-9]+[a-z]?([.:]|[[:space:]]|$)/ }'
AWK_BODY='{ h = head($0); if (on) { if ($0 ~ /^## / || is_id(h)) exit; print; next } if (index(h, id) == 1 && substr(h, length(id) + 1, 1) ~ /^[.: ]$/) { on = 1; print } }'
section() { awk -v id="$2" "$AWK_HEAD $AWK_ISID $AWK_BODY" "$1"; }
sec_count() { printf '%s\n' "$1" | grep -cF -- "$2" || true; }

echo "=== trigger line: one fixed string, exactly once per gate skill ==="
case_begin "trigger-line-once-per-skill" "skills/make-outline-plan/SKILL.md"
for f in "$MOP" "$MDP" "$WCD" "$UD" "$WS"; do
  check "${f#"$SK"/}: trigger line exactly once" 1 "$(count_fixed "$TRIGGER" "$f")"
done
case_end

echo "=== CPA-3 owns the --gate protocol ==="
case_begin "cpa3-gate-protocol" "skills/_shared/confirm-plan.md"
S="$(section "$CPA" CPA-3)"
check "CPA-3 section extracted (non-empty)" yes "$([ -n "$S" ] && echo yes || echo no)"
check "CPA-3 runs next-step --gate" yes "$([ "$(sec_count "$S" 'next-step" --gate')" -ge 1 ] && echo yes || echo no)"
check "CPA-3 names --scope-change-approved" yes "$([ "$(sec_count "$S" '--scope-change-approved')" -ge 1 ] && echo yes || echo no)"
for v in proceed ask present-and-stop none; do
  check "CPA-3 names GATE_ACTION value $v" yes "$([ "$(sec_count "$S" "\`$v\`")" -ge 1 ] && echo yes || echo no)"
done
check "CPA-3 has a display-only GATE_CONFIRM_ line" yes \
  "$(printf '%s\n' "$S" | grep -F 'GATE_CONFIRM_' | grep -qiE $'display|\xe8\xa1\xa8\xe7\xa4\xba' && echo yes || echo no)"
case_end

echo "=== gate sections: non-empty, carry the trigger, zero bin/confirm-off ==="
case_begin "gate-sections-no-confirm-off" "skills/write-code/SKILL.md"
for pair in "$MOP:MOP-8" "$MDP:MDP-7" "$WCD:WCD-6" "$UD:UD-5" "$WS:WS-7" "$CPA:CPA-3"; do
  f="${pair%:*}"; id="${pair##*:}"; S="$(section "$f" "$id")"
  check "$id: section extracted (non-empty)" yes "$([ -n "$S" ] && echo yes || echo no)"
  if [ "$id" = "CPA-3" ]; then needle="--gate"; else needle="$TRIGGER"; fi
  check "$id: section carries the trigger" yes "$([ "$(sec_count "$S" "$needle")" -ge 1 ] && echo yes || echo no)"
  check "$id: zero bin/confirm-off" 0 "$(sec_count "$S" 'bin/confirm-off')"
done
case_end

echo "=== make-detail-plan: gate before CONV_LANG, detector folded into --gate ==="
case_begin "mdp7-order-and-scope-change" "skills/make-detail-plan/SKILL.md"
T_LN="$(grep -nF -- "$TRIGGER" "$MDP" | head -n 1 | cut -d: -f1)"
C_LN="$(grep -nF 'CONV_LANG' "$MDP" | head -n 1 | cut -d: -f1)"
check "trigger line found" yes "$([ -n "$T_LN" ] && echo yes || echo no)"
check "CONV_LANG line found" yes "$([ -n "$C_LN" ] && echo yes || echo no)"
check "trigger line precedes the first CONV_LANG line" yes \
  "$([ -n "$T_LN" ] && [ -n "$C_LN" ] && [ "$T_LN" -lt "$C_LN" ] && echo yes || echo no)"
check "no direct detect-scope-change call" 0 "$(count_fixed 'detect-scope-change' "$MDP")"
check "MDP-7 names --scope-change-approved" yes \
  "$([ "$(sec_count "$(section "$MDP" MDP-7)" '--scope-change-approved')" -ge 1 ] && echo yes || echo no)"
case_end

echo "=== worktree-start: --headless exception line ==="
case_begin "worktree-start-headless-exception" "skills/worktree-start/SKILL.md"
S="$(section "$WS" WS-7)"
check "WS-7 has the --headless skip-the-gate-check line" yes \
  "$(printf '%s\n' "$S" | grep -F -- '--headless' | grep -qF 'skip the gate check' && echo yes || echo no)"
check "the --headless line resolves to proceed" yes \
  "$(printf '%s\n' "$S" | grep -F 'skip the gate check' | grep -qF 'proceed' && echo yes || echo no)"
case_end

# branch <section-text> <value>: from the line naming `GATE_ACTION=<value>` up to the next
# line naming any other `GATE_ACTION=` value (or the section end).
AWK_BRANCH='{ if (on && index($0, "GATE_ACTION=") && !index($0, tag)) exit; if (index($0, tag)) on = 1; if (on) print }'
branch() { printf '%s\n' "$1" | awk -v tag="\`GATE_ACTION=$2\`" "$AWK_BRANCH"; }
# branch_ok <file> <ID> <value> <marker>: yes when that branch exists in the section and carries its marker.
branch_ok() {
  local b; b="$(branch "$(section "$1" "$2")" "$3")"
  if [ -n "$b" ] && [ "$(sec_count "$b" "$4")" -ge 1 ]; then echo yes; else echo no; fi
}
# cpa_def_ok <file> <value> <marker>: CPA-3 defines `<value>` once, as a bullet carrying <marker>.
cpa_def_ok() {
  local d; d="$(section "$1" CPA-3 | grep -E -- "^- \`$2\`( \([^)]*\))?:")"
  if [ "$(sec_count "$d" "- \`$2\`")" -eq 1 ] && [ "$(sec_count "$d" "$3")" -ge 1 ]; then echo yes; else echo no; fi
}
file_of() {
  case "$1" in
    MOP-8) echo "$MOP" ;; MDP-7) echo "$MDP" ;;
    WCD-6) echo "$WCD" ;; UD-5) echo "$UD" ;; WS-7) echo "$WS" ;; *) echo "" ;;
  esac
}

echo "=== each gate section names both the proceed (OFF) and the ask (ON) branch ==="
case_begin "gate-sections-name-both-branches" "skills/make-outline-plan/SKILL.md"
# Rows: id|proceed marker|ask marker — the marker is what makes each branch the OFF / ON one.
while IFS='|' read -r id pm am; do
  f="$(file_of "$id")"
  check "$id: section carries the trigger" yes "$([ "$(sec_count "$(section "$f" "$id")" "$TRIGGER")" -ge 1 ] && echo yes || echo no)"
  check "$id: proceed branch carries its OFF marker" yes "$(branch_ok "$f" "$id" proceed "$pm")"
  check "$id: ask branch carries its ON marker" yes "$(branch_ok "$f" "$id" ask "$am")"
done <<'ROWS'
MOP-8|without `<<WORKFLOW_CONFIRM_OUTLINE>>`|WORKFLOW_CONFIRM_OUTLINE: {
MDP-7|WORKFLOW_MARK_STEP_detail_complete|WORKFLOW_CONFIRM_DETAIL: {
WCD-6|no user wait|present the file list
UD-5|without waiting|AskUserQuestion
WS-7|surface summary, proceed.|AskUserQuestion
ROWS
case_end

# CI-5 ask emits the CONFIRM_INTENT sentinel that hooks/lib/sentinel-patterns.js reads.
case_begin "ci5-emits-confirm-intent" "skills/clarify-intent/SKILL.md"
check "CI-5: ask branch carries its ON marker" yes "$(branch_ok "$CI" CI-5 ask 'WORKFLOW_CONFIRM_INTENT: {')"
case_end

case_begin "cpa3-defines-four-gate-actions" "skills/_shared/confirm-plan.md"
check "CPA-3 proceed = the caller's OFF branch" yes "$(cpa_def_ok "$CPA" proceed "OFF branch")"
check "CPA-3 proceed covers plan stages" yes "$(cpa_def_ok "$CPA" proceed "plan stages: print a one-paragraph prose summary")"
check "CPA-3 ask = the caller's ON branch" yes "$(cpa_def_ok "$CPA" ask "ON branch")"
check "CPA-3 present-and-stop ends the turn" yes "$(cpa_def_ok "$CPA" present-and-stop "end the turn")"
check "CPA-3 none takes neither branch" yes "$(cpa_def_ok "$CPA" none "take neither branch")"
case_end

echo "=== #2729 stage 5: CPA-2 duty follows each stage's gate; receipt-based enforcement, no cap ==="
case_begin "cpa2-gate-duty-and-receipt" "skills/_shared/confirm-plan.md"
yn() { if "$@"; then echo yes; else echo no; fi; }
S2="$(section "$CPA" CPA-2)"
check "CPA-2 section extracted (non-empty)" yes "$(yn test -n "$S2")"
check "Steps: no bare 'CPA-1 through CPA-3 always run.'" 0 "$(count_fixed 'CPA-1 through CPA-3 always run.' "$CPA")"
check "Steps: CPA-1..3 run regardless of the gate, and the gate decides CPA-2's closing" yes \
  "$(yn grep -qiE 'regardless of the gate.*CPA-2|CPA-2.*regardless of the gate|gate (decides|determines|selects).*CPA-2' "$CPA")"
check "CPA-2: OFF puts the link once inside the summary" yes \
  "$(printf '%s\n' "$S2" | grep -E '\bOFF\b' | grep -iE 'summary' | grep -qiE 'once' && echo yes || echo no)"
check "CPA-2: ON / ERROR end the plan presentation turn with the link lines" yes \
  "$(printf '%s\n' "$S2" | grep -E '\bON\b' | grep -E 'ERROR' | grep -qiE 'last text block|end' && echo yes || echo no)"
check "CPA-2: no sentence after the link lines" yes "$(printf '%s\n' "$S2" | grep -qiE 'no (text|sentence|prose) after|nothing after|not follow' && echo yes || echo no)"
check "CPA-2: URL-capable env without URL -> publish before presenting" yes \
  "$(printf '%s\n' "$S2" | grep -qiE 'publish.*(before|first)|(before|first).*publish' && echo yes || echo no)"
check "the 'does not read CONFIRM_<STEP>' sentence is gone" 0 "$(count_fixed 'does not read `CONFIRM_<STEP>`' "$CPA")"
check "the deny-cap sentence (third echo passes) is gone" 0 "$(grep -ciE 'third echo passes|two denies in a row' "$CPA" || true)"
check "Enforcement (PreToolUse) names confirm-checkpoint.js and the presentation receipt" yes \
  "$(grep -F 'confirm-checkpoint.js' "$CPA" | grep -qiE 'receipt' && echo yes || echo no)"
check "Enforcement states there is no cap" yes "$(yn grep -qiE 'no cap|without a cap|never passes after' "$CPA")"
check "Enforcement (Stop): stop-confirm-plan-guard.js reads the gate" yes \
  "$(grep -F 'stop-confirm-plan-guard.js' "$CPA" | grep -qiE 'gate' && echo yes || echo no)"
case_end

echo "=== #2729 stage 5: the gate line names CPA-3's branch; OFF proceed and Stop receipt wording ==="
case_begin "cpa-gate-line-proceed-and-stop-receipt" "skills/_shared/confirm-plan.md"
check "Steps: the regardless-of-the-gate line also names CPA-3's branch" yes \
  "$(grep -E 'CPA-1.*regardless of the gate' "$CPA" | grep -F 'CPA-2' | grep -qF 'CPA-3' && echo yes || echo no)"
check "CPA-3 proceed (OFF) no longer ends the last text block with the link" 0 \
  "$(section "$CPA" CPA-3 | grep -E -- '^- `proceed`' | grep -cF 'last text block ends with the CPA-2 plan-link line' || true)"
check "Enforcement (Stop): stop-confirm-plan-guard.js records the presentation receipt" yes \
  "$(grep -F 'stop-confirm-plan-guard.js' "$CPA" | grep -qF 'receipt' && echo yes || echo no)"
case_end

echo "=== mutation probe: the branch assertions can fail (temp copies only) ==="
case_begin "branch-assertion-mutation-probe" "skills/write-code/SKILL.md"
MUT="$(make_tmp)"; trap 'rm -rf "$MUT"' EXIT
sed -e 's/GATE_ACTION=proceed/GATE_ACTION=TMPSWAP/' -e 's/GATE_ACTION=ask/GATE_ACTION=proceed/' -e 's/GATE_ACTION=TMPSWAP/GATE_ACTION=ask/' "$WCD" > "$MUT/wcd-swapped.md"
grep -vF '`GATE_ACTION=ask`' "$WCD" > "$MUT/wcd-no-ask.md"
sed -e 's/OFF branch/ON-SWAP branch/' -e 's/ON branch/OFF branch/' -e 's/ON-SWAP branch/ON branch/' "$CPA" > "$MUT/cpa-swapped.md"
check "control: the unmutated copy passes" yes "$(cp "$WCD" "$MUT/wcd-orig.md"; branch_ok "$MUT/wcd-orig.md" WCD-6 proceed "no user wait")"
check "swapped branches: proceed marker check fails" no "$(branch_ok "$MUT/wcd-swapped.md" WCD-6 proceed "no user wait")"
check "swapped branches: ask marker check fails" no "$(branch_ok "$MUT/wcd-swapped.md" WCD-6 ask "present the file list")"
check "removed ask branch: ask check fails" no "$(branch_ok "$MUT/wcd-no-ask.md" WCD-6 ask "present the file list")"
check "swapped CPA-3 OFF/ON: proceed definition check fails" no "$(cpa_def_ok "$MUT/cpa-swapped.md" proceed "OFF branch")"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
