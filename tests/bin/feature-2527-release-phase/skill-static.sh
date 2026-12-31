#!/usr/bin/env bash
# skill-static.sh — #2527 3-6..3-8 / 4-5: release responsibilities moved between skills (static checks).
# Tests: skills/commit-push/SKILL.md, skills/worktree-end/SKILL.md, skills/merge-to-main/SKILL.md, skills/get-release-approval/SKILL.md, .env.example
# Tags: scope:issue-specific, workflow, release-phase, skill-static
# TL1: grep over the worktree copies (LOCAL, not the deployed ~/.claude copies).
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

# TL3 gap (not caught here): whether the model follows the moved steps at run time.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh
# category: skill-orchestration.
CP_MD="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/commit-push/SKILL.md"
WE_MD="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/worktree-end/SKILL.md"
MM_MD="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/merge-to-main/SKILL.md"
GA_MD="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/get-release-approval/SKILL.md"
ENV_EX="$_HELPERS_SCRIPT_CHECKOUT_ROOT/.env.example"
body() { if [ -f "$1" ]; then cat "$1"; else printf 'MISSING_FILE:%s' "$1"; fi; }
# longest_fence <file> — the most content lines inside any fenced code block.
longest_fence() {
  [ -f "$1" ] || { printf 'MISSING_FILE'; return; }
  awk '/^[[:space:]]*```/ { if (inb) { if (n > m) m = n; inb = 0 } else { inb = 1; n = 0 } next }
       inb { n++ } END { print m + 0 }' "$1"
}

case_begin "/commit-push: no CP-3, no /worktree-end hand-off" "skills/commit-push/SKILL.md"
cp="$(body "$CP_MD")"
check_contains "file present" "$cp" "commit"
check_not_contains "CP-3 removed" "$cp" "CP-3"
check_not_contains "no /worktree-end guidance" "$cp" "/worktree-end"
case_end

case_begin "/worktree-end: no USER_VERIFIED, no gh pr merge" "skills/worktree-end/SKILL.md"
we="$(body "$WE_MD")"
check_contains "file present" "$we" "worktree"
check_not_contains "USER_VERIFIED removed" "$we" "USER_VERIFIED"
check_not_contains "gh pr merge removed" "$we" "gh pr merge"
check_not_contains "no merge / wait-for-web-merge AskUserQuestion" "$we" "wait-for-web-merge"
case_end

case_begin "/merge-to-main: the old skill name and prefix are gone" "skills/merge-to-main/SKILL.md"
mm="$(body "$MM_MD")"
check_contains "file present" "$mm" "merge"
check_not_contains "old /deliver name gone" "$mm" "/deliver"
check_not_contains "old DL- prefix gone" "$mm" "DL-"
case_end

case_begin "new SKILL.md files carry no code block of 3+ lines" "skills/get-release-approval/SKILL.md"
ga_f="$(longest_fence "$GA_MD")"; mm_f="$(longest_fence "$MM_MD")"
check "get-release-approval longest fence < 3" "$([ "$ga_f" != MISSING_FILE ] && [ "$ga_f" -lt 3 ] && echo ok || echo "$ga_f")" "ok"
check "merge-to-main longest fence < 3" "$([ "$mm_f" != MISSING_FILE ] && [ "$mm_f" -lt 3 ] && echo ok || echo "$mm_f")" "ok"
case_end

case_begin "/worktree-end: no gh-only PR lookup" "skills/worktree-end/SKILL.md"
check_not_contains "gh-only PR lookup gone from the whole skill" "$(body "$WE_MD")" "gh pr view --json number"
case_end

case_begin "/get-release-approval: web-merge branch waits in the background without asking the human to report" "skills/get-release-approval/SKILL.md"
ga="$(body "$GA_MD")"
for kw in web_merge_pending web_merge_done web_merge_closed wait-web-merge.sh "WEB_MERGE=timeout"; do
  check_contains "GA names $kw" "$ga" "$kw"
done
bg_near="$( [ -f "$GA_MD" ] && grep -n 'wait-web-merge' "$GA_MD" | grep -c 'run_in_background' || true)"
check "run_in_background on a wait-web-merge line" "$([ "${bg_near:-0}" -ge 1 ] && echo ok || echo none)" "ok"
asks="$( [ -f "$GA_MD" ] && grep -ciE 'let me know|tell me when|report (back|the merge)|notify me' "$GA_MD" || true)"
check "no wording asking the human to report the merge" "${asks:-0}" "0"
to_lines="$( [ -f "$GA_MD" ] && grep -c 'WEB_MERGE=timeout' "$GA_MD" || true)"
check "WEB_MERGE=timeout reported on one line" "${to_lines:-0}" "1"
case_end

case_begin ".env.example: decision-G AUTO_MERGE_PR comment block" ".env.example"
amp_n="$( [ -f "$ENV_EX" ] && grep -n '^AUTO_MERGE_PR=on$' "$ENV_EX" | head -n 1 | cut -d: -f1)"
check "AUTO_MERGE_PR=on present" "$([ -n "$amp_n" ] && echo ok || echo missing)" "ok"
if [ -n "$amp_n" ] && [ "$amp_n" -gt 3 ]; then
  g3="$(sed -n "$((amp_n - 3)),$((amp_n - 1))p" "$ENV_EX")"
else
  g3=""
fi
want_g3="# on (default): after you approve the USER_VERIFIED sentinel dialog, Claude merges the pull request and syncs your local repo.
# off: Claude never merges; you merge the pull request on GitHub and the workflow resumes automatically.
# ENFORCE_WORKTREE=on only (pull_request delivery); ignored when ENFORCE_WORKTREE=off."
check "three G lines immediately precede AUTO_MERGE_PR=on" "$g3" "$want_g3"
env_body="$(body "$ENV_EX")"
check_not_contains "old 'still asking for confirmation first' sentence gone" "$env_body" "still asking for confirmation first"
check_not_contains "old 'manual merge' sentence gone" "$env_body" "Set off to leave every pull request for a manual merge."
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
