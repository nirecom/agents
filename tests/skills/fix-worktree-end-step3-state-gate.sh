#!/bin/bash
# tests/skills/fix-worktree-end-step3-state-gate.sh
# Tests: skills/worktree-end/SKILL.md, skills/merge-to-main/SKILL.md
# Tags: worktree, end, cleanup, skill, bin, scope:issue-specific, deliver, merge-to-main, remote-head
#
# Tests for the PR state gate added to /worktree-end Step 3 (issue #358).
# #2527 moved the merge and its PR state gate to /merge-to-main MM-3 (bin/workflow/pr-state).
# #1669 took remote-head deletion out of the merge flags and into the MM-3c sub-step.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

MM_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/merge-to-main/SKILL.md"
WE_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/SKILL.md"

# has_line <label> <literal> — pass when the merge-to-main SKILL.md carries the literal.
has_line() {
    if grep -qF -- "$2" "$MM_SKILL"; then pass "$1"; else fail "$1" "not found: $2"; fi
}
# lacks_line <label> <literal> — pass when the merge-to-main SKILL.md does not carry the literal.
lacks_line() {
    if grep -qF -- "$2" "$MM_SKILL"; then fail "$1" "still present: $2"; else pass "$1"; fi
}

# D11 — /merge-to-main MM-3 PR state gate contract (was worktree-end Step 3)
case_begin "D11a state gate reads PR_STATE from the pr-state CLI" "skills/merge-to-main/SKILL.md"
has_line "D11a step3_has_state_gate_command" 'bin/workflow/pr-state"` and read `PR_STATE=`'
case_end

# D11b: backtick-delimited MERGED skips the re-merge, runs the MM-3c remote-head delete, then MM-5
case_begin "D11b MERGED runs MM-3c then routes to completion" "skills/merge-to-main/SKILL.md"
has_line "D11b step3_merged_runs_mm3c_then_completion" '`MERGED` → already delivered; run MM-3c, then go to MM-5'
case_end

# D11c + D11d: CLOSED surfaces an explicit stop; UNKNOWN fails closed (same line)
case_begin "D11c CLOSED surfaces the state and stops" "skills/merge-to-main/SKILL.md"
has_line "D11c step3_closed_surfaces_error" '`CLOSED` or `UNKNOWN` → surface the state and stop'
case_end

case_begin "D11d UNKNOWN fails closed" "skills/merge-to-main/SKILL.md"
has_line "D11d step3_failclosed_unknown" '`UNKNOWN` → surface the state and stop'
case_end

# D11e: worktree-end no longer merges (the gate must not be duplicated there)
case_begin "D11e worktree-end issues no merge command" "skills/worktree-end/SKILL.md"
if grep -qE 'gh pr merge|glab mr merge' "$WE_SKILL"; then
    fail "D11e worktree_end_no_merge" "worktree-end still issues a merge command"
else
    pass "D11e worktree_end_no_merge"
fi
case_end

# #1669 — the merge commands no longer delete the head; MM-3c owns that, on every MERGED path
case_begin "merge commands carry no head-deleting flag" "skills/merge-to-main/SKILL.md"
lacks_line "no --delete-branch" "--delete-branch"
lacks_line "no --remove-source-branch" "--remove-source-branch"
case_end

case_begin "MM-3c sub-step calls the delete-remote-head CLI" "skills/merge-to-main/SKILL.md"
has_line "MM-3c sub-step present" "MM-3c"
has_line "delete-remote-head.sh referenced" "delete-remote-head.sh"
case_end

case_begin "non-zero merge exit re-checks pr-state and still runs MM-3c" "skills/merge-to-main/SKILL.md"
has_line "non-zero merge -> pr-state -> MERGED -> MM-3c, then MM-3a" 'Merge exits non-zero → re-run pr-state; MERGED → MM-3c, then MM-3a'
case_end

# line_of <literal> — first line number of the literal in the merge-to-main SKILL.md (empty when absent).
line_of() { grep -nF -- "$1" "$MM_SKILL" | head -n 1 | cut -d: -f1; }
# in_mm3_table <label> <literal> — the literal sits in MM-3's branch table: after `MM-3.`, before `MM-3a.`.
in_mm3_table() {
    local head_n sub_n lit_n
    head_n="$(grep -n '^MM-3\.' "$MM_SKILL" | head -n 1 | cut -d: -f1)"
    sub_n="$(grep -n '^MM-3a\.' "$MM_SKILL" | head -n 1 | cut -d: -f1)"
    lit_n="$(line_of "$2")"
    if [ -n "$head_n" ] && [ -n "$sub_n" ] && [ -n "$lit_n" ] && [ "$head_n" -lt "$lit_n" ] && [ "$lit_n" -lt "$sub_n" ]; then
        pass "$1"
    else
        fail "$1" "MM-3=${head_n:-?} literal=${lit_n:-absent} MM-3a=${sub_n:-?}: $2"
    fi
}

# D6: every MM-3 state branch, and the exit-0 path through MM-3c, sits in the MM-3 table above MM-3a
case_begin "MM-3 branch table holds the exit-0, NONE and CLOSED/UNKNOWN lines above MM-3a" "skills/merge-to-main/SKILL.md"
in_mm3_table "merge exit 0 -> MM-3c, then MM-3a" 'Merge exits 0 → MM-3c, then MM-3a'
# The root token is held apart so these literals are not read as root-joined code paths.
amr_token='$AGENTS_MAIN_ROOT'
in_mm3_table "NONE probe line" "\`NONE\` → run \`bash \"${amr_token}/bin/probe-remote-bootstrap.sh\" \"<WORKTREE_PATH>\"\`"
in_mm3_table "CLOSED/UNKNOWN stop line" '`CLOSED` or `UNKNOWN` → surface the state and stop'
case_end

# D3 + D6: MM-3c is one standalone CLI call plus one fail-open directive
case_begin "MM-3c calls the CLI as one standalone call and stays fail-open" "skills/merge-to-main/SKILL.md"
mm3c="$(awk '/^MM-3c\./ { inb = 1 } inb && /^[[:space:]]*$/ { exit } inb { print }' "$MM_SKILL")"
# mm3c_has <label> <literal> — pass when the MM-3c sub-step paragraph carries the literal.
mm3c_has() {
    case "$mm3c" in *"$2"*) pass "$1" ;; *) fail "$1" "not in MM-3c: $2 | MM-3c=[$mm3c]" ;; esac
}
mm3c_has "MM-3c heading" "MM-3c. **Delete the remote head (fail-open):**"
mm3c_has "D3 invocation literal" "bash \"${amr_token}/skills/merge-to-main/scripts/delete-remote-head.sh\" \"<WORKTREE_PATH>\" <PR_NUMBER>"
mm3c_has "reads REMOTE_HEAD" "REMOTE_HEAD"
mm3c_has "exit 2 is reported via /supervisor-report" "/supervisor-report"
if printf '%s\n' "$mm3c" | grep -qiE "(never|not|n't) treat the merge as (a )?fail"; then
    pass "MM-3c never treats the merge as failed"
else
    fail "MM-3c never treats the merge as failed" "MM-3c=[$mm3c]"
fi
case_end

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
