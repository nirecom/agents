#!/usr/bin/env bash
# tests/skills/feat-2490-gate-trigger-uniformity.sh
# Tests: skills/_shared/confirm-plan.md, skills/update-docs/SKILL.md
# Tags: tl2, static, confirm-gate, skill-prompt, scope:issue-specific, pwsh-not-required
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
UD="$SK/update-docs/SKILL.md"
# The drivers of clarify-intent, make-outline-plan, make-detail-plan, worktree-start and write-code take each GATE_ACTION themselves:
# tests/skills/feature-3331-{clarify-intent-driver-completion,drivers-workflow-outline-gate,make-detail-plan-driver-review,worktree-start-driver,drivers-workflow-write-code}.js.
# The reference to CPA-3, backticked or bare; the sentence around it is not pinned.
TRIGGER_RE='skills/_shared/confirm-plan\.md`? CPA-3'

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }
sec_triggers() { printf '%s\n' "$1" | grep -cE -- "$TRIGGER_RE" || true; }

# section <file> <ID>: from the first line whose head (after blanks, ** or #) is
# "<ID>." / "<ID>:" / "<ID> ", up to (not including) the next step-ID line or "## ".
# Each awk fragment stays on one line so check-case-markers can split cases safely.
AWK_HEAD='function head(s) { sub(/^[[:space:]]*/, "", s); sub(/^\*\*/, "", s); sub(/^#+[[:space:]]*/, "", s); return s }'
AWK_ISID='function is_id(s) { return s ~ /^[A-Z]+-[0-9]+[a-z]?([.:]|[[:space:]]|$)/ }'
AWK_BODY='{ h = head($0); if (on) { if ($0 ~ /^## / || is_id(h)) exit; print; next } if (index(h, id) == 1 && substr(h, length(id) + 1, 1) ~ /^[.: ]$/) { on = 1; print } }'
section() { awk -v id="$2" "$AWK_HEAD $AWK_ISID $AWK_BODY" "$1"; }
sec_count() { printf '%s\n' "$1" | grep -cF -- "$2" || true; }

echo "=== CPA-3 owns the --gate protocol ==="
case_begin "cpa3-gate-protocol" "skills/_shared/confirm-plan.md"
S="$(section "$CPA" CPA-3)"
check "CPA-3 section extracted (non-empty)" yes "$([ -n "$S" ] && echo yes || echo no)"
check "CPA-3 names --scope-change-approved" yes "$([ "$(sec_count "$S" '--scope-change-approved')" -ge 1 ] && echo yes || echo no)"
check "CPA-3 has a display-only GATE_CONFIRM_ line" yes \
  "$(printf '%s\n' "$S" | grep -F 'GATE_CONFIRM_' | grep -qiE $'display|\xe8\xa1\xa8\xe7\xa4\xba' && echo yes || echo no)"
case_end

echo "=== gate sections: non-empty, carry the trigger, zero bin/confirm-off ==="
case_begin "gate-sections-no-confirm-off" "skills/update-docs/SKILL.md"
for pair in "$UD:UD-5" "$CPA:CPA-3"; do
  f="${pair%:*}"; id="${pair##*:}"; S="$(section "$f" "$id")"
  check "$id: section extracted (non-empty)" yes "$([ -n "$S" ] && echo yes || echo no)"
  if [ "$id" = "CPA-3" ]; then n="$(sec_count "$S" '--gate')"; else n="$(sec_triggers "$S")"; fi
  check "$id: section carries the trigger" yes "$([ "$n" -ge 1 ] && echo yes || echo no)"
  check "$id: zero bin/confirm-off" 0 "$(sec_count "$S" 'bin/confirm-off')"
done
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
file_of() {
  case "$1" in
    UD-5) echo "$UD" ;; *) echo "" ;;
  esac
}

echo "=== each gate section names both the proceed (OFF) and the ask (ON) branch ==="
case_begin "gate-sections-name-both-branches" "skills/update-docs/SKILL.md"
# Rows: id|proceed marker|ask marker — the marker is what makes each branch the OFF / ON one.
while IFS='|' read -r id pm am; do
  f="$(file_of "$id")"
  check "$id: section carries the trigger" yes "$([ "$(sec_triggers "$(section "$f" "$id")")" -ge 1 ] && echo yes || echo no)"
  check "$id: proceed branch carries its OFF marker" yes "$(branch_ok "$f" "$id" proceed "$pm")"
  check "$id: ask branch carries its ON marker" yes "$(branch_ok "$f" "$id" ask "$am")"
done <<'ROWS'
UD-5|without waiting|AskUserQuestion
ROWS
case_end

echo "=== mutation probe: the branch assertions can fail (temp copies only) ==="
case_begin "branch-assertion-mutation-probe" "skills/update-docs/SKILL.md"
MUT="$(make_tmp)"; trap 'rm -rf "$MUT"' EXIT
sed -e 's/GATE_ACTION=proceed/GATE_ACTION=TMPSWAP/' -e 's/GATE_ACTION=ask/GATE_ACTION=proceed/' -e 's/GATE_ACTION=TMPSWAP/GATE_ACTION=ask/' "$UD" > "$MUT/ud-swapped.md"
grep -vF '`GATE_ACTION=ask`' "$UD" > "$MUT/ud-no-ask.md"
check "control: the unmutated copy passes" yes "$(cp "$UD" "$MUT/ud-orig.md"; branch_ok "$MUT/ud-orig.md" UD-5 proceed "without waiting")"
check "swapped branches: proceed marker check fails" no "$(branch_ok "$MUT/ud-swapped.md" UD-5 proceed "without waiting")"
check "swapped branches: ask marker check fails" no "$(branch_ok "$MUT/ud-swapped.md" UD-5 ask "AskUserQuestion")"
check "removed ask branch: ask check fails" no "$(branch_ok "$MUT/ud-no-ask.md" UD-5 ask "AskUserQuestion")"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
