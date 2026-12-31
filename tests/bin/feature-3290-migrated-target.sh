#!/usr/bin/env bash
# Tests: bin/github-issues/close-not-planned.sh, bin/github-issues/lib/not-planned-close.sh, skills/issue-close-migrated/scripts/pre-flight.sh
# Tags: TL2, bin, github-issues, issue-close-migrated, meta, gh, fail-closed, table-driven, scope:issue-specific
# Which target a migrated close may name, through both callers of the shared check. gh is a stub that
# records every call, so a refusal is seen as a run without any write.
# TL3 gap (what this test does NOT catch):
# - GitHub refusing the edit, the comment or the close, and the real shape of a failed label read.
# - A session that follows the guidance of a refusal and retries with a sub-issue.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
readonly TMPDIR_BASE
trap 'rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMPDIR_BASE/cwd" "$TMPDIR_BASE/gh"
harness_git_init "$TMPDIR_BASE/cwd"
git -C "${TMPDIR_BASE:?}/cwd" remote add origin https://github.com/example-org/example-repo.git
unset GH_REPO
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3290/_gh.sh"
gh_stub_install "$TMPDIR_BASE/gh"

CLOSE="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/close-not-planned.sh"
PREFLIGHT="$SCRIPT_CHECKOUT_ROOT/skills/issue-close-migrated/scripts/pre-flight.sh"
ERRF="$TMPDIR_BASE/err"

# 10, 20: ordinary issues; the title of 20 reads like a meta issue and its label only resembles one.
# 30, 35, 40: meta issues with 25 open and one closed, no, and one sub-issue. 50: sub-issues unreadable.
# 60: closed. 70: labels unreadable. 75: nothing readable.
node - >"$TMPDIR_BASE/world" <<'JS'
const issues = {
  10: { state: "OPEN" }, 20: { state: "OPEN", title: "Group: not a meta issue", labels: ["metadata", "bug"] },
  30: { state: "OPEN", labels: ["bug", "meta"], children: [399] }, 35: { state: "OPEN", labels: ["meta"] },
  40: { state: "OPEN", labels: ["meta"], children: [20] }, 50: { state: "OPEN", labels: ["meta"], children: [20], fail: ["sub_issues"] },
  60: { state: "CLOSED" }, 70: { state: "OPEN", labels: null }, 75: { state: "OPEN", fail: ["view"] },
  399: { state: "CLOSED", title: "leftover topic 399" },
};
for (let n = 301; n <= 325; n++) { issues[n] = { state: "OPEN", title: `leftover topic ${n}` }; issues[30].children.push(n); }
process.stdout.write(JSON.stringify({ repo: "example-org/example-repo", issues }));
JS
WORLD="$(<"$TMPDIR_BASE/world")"

# run <close|pre> <type> <N> [<INTO>] — a fresh world, then one script. Sets RC, ERR, WRITES.
run() {
  local cmd
  if [ "$1" = close ]; then cmd=("$CLOSE" --type "$2" ${4:+--into "$4"} "$3"); else cmd=("$PREFLIGHT" "$3" "$2" ${4:+"$4"}); fi
  gh_world "$WORLD"
  RC=0
  (cd "$TMPDIR_BASE/cwd" && run_with_timeout 60 bash "${cmd[@]}") >"$TMPDIR_BASE/out" 2>"$ERRF" </dev/null || RC=$?
  ERR="$(<"$ERRF")"
  WRITES="$(gh_writes)"
}

# refused <script> <N> <INTO> <what> — exit 3, no write, and the parts every refusal names.
refused() {
  run "$1" migrated "$2" "$3"
  check "$1: $4: exit 3" 3 "$RC"
  check "$1: $4: gh was asked, and nothing was written" "asked|" "$([ "$(gh_calls)" -eq 0 ] || printf asked)|$WRITES"
  has "$1: $4: names the target" "#$3\\b" "$ERR"
  has "$1: $4: points at /issue-create" "/issue-create" "$ERR"
  has "$1: $4: says the user can close it on the web" "\\bweb\\b" "$ERR"
}

# passes <script> <type> <N> <INTO> <what> — exit 0; only the close script writes, and in this order.
passes() {
  local want="" note="Closing as cancelled."
  [ "$2" = cancelled ] || note="Closing as migrated — work continues in #$4."
  [ "$1" = pre ] || want="issue edit $3 --add-label status:$2"$'\n'"issue comment $3 --body $note"$'\n'"issue close $3 --reason not planned"
  run "$1" "$2" "$3" "$4"
  check "$1: $5: exit 0" 0 "$RC"
  check "$1: $5: the writes" "$want" "$WRITES"
}

case_begin "close-refuses-a-meta-target" "bin/github-issues/close-not-planned.sh"
refused close 10 30 "an ordinary issue into a meta issue"
refused close 70 30 "a source without readable labels"
refused close 70 20 "a source without readable labels, an ordinary target"
refused close 10 70 "a target without readable labels"
case_end

case_begin "preflight-refuses-a-meta-target" "skills/issue-close-migrated/scripts/pre-flight.sh"
refused pre 10 30 "an ordinary issue into a meta issue"
refused pre 70 20 "a source without readable labels, an ordinary target"
refused pre 10 70 "a target without readable labels"
case_end

case_begin "refusal-lists-open-sub-issues" "bin/github-issues/lib/not-planned-close.sh"
for script in close pre; do
  run "$script" migrated 10 30
  has "$script: the reason is the meta target" "\\bmeta\\b" "$ERR"
  listed="$(grep -oE 'leftover topic [0-9]+' <<<"$ERR" | sort -u)"
  check "$script: 20 of the 25 open sub-issues are listed" 20 "$(grep -c . <<<"$listed")"
  check "$script: the closed sub-issue is not" 0 "$(grep -c 399 <<<"$listed")"
  check "$script: each title stands beside its number" 20 "$(grep -cE '#(3[0-9]{2})\b.*leftover topic \1\b' <<<"$ERR")"
done
run close migrated 10 35
check "a meta target without sub-issues is refused too" 3 "$RC"
has "and /issue-create is still offered" "/issue-create" "$ERR"
case_end

case_begin "unreadable-sub-issues-still-refuse" "bin/github-issues/lib/not-planned-close.sh"
run close migrated 10 35
empty_line="$(grep -iE 'sub-issue' <<<"$ERR" | sed 's/#35/#N/g')"
for script in close pre; do
  refused "$script" 10 50 "a meta target whose sub-issues cannot be read"
  has "$script: says that the list could not be read" "(could not|cannot|can't|unable to|failed to) (be )?(read|list|fetch|get|load)|unreadable" "$ERR"
  if [ "$(grep -iE 'sub-issue' <<<"$ERR" | sed 's/#50/#N/g')" != "$empty_line" ]; then
    pass "$script: an unreadable list does not read like an empty one"
  else
    fail "$script: an unreadable list does not read like an empty one" "$ERR"
  fi
done
case_end

case_begin "allowed-targets-behave-as-before" "bin/github-issues/close-not-planned.sh"
passes close migrated 10 20 "an ordinary target"
passes close migrated 40 30 "a meta issue into a meta issue"
passes close migrated 40 20 "a meta issue into an ordinary issue"
passes close cancelled 10 "" "a cancelled issue"
passes close cancelled 40 "" "a cancelled meta issue"
passes close cancelled 70 "" "a cancelled issue without readable labels"
case_end

case_begin "preflight-allowed-targets" "skills/issue-close-migrated/scripts/pre-flight.sh"
passes pre migrated 10 20 "an ordinary target"
passes pre migrated 40 30 "a meta issue into a meta issue"
passes pre cancelled 10 "" "a cancelled issue"
case_end

# Each row stops before any write; the message tells it apart from another defect.
case_begin "argument-and-state-defects-exit-1" "bin/github-issues/close-not-planned.sh"
while IFS='|' read -r script type number into what message; do
  run "$script" "$type" "$number" "$into"
  check "$script: $what: exit 1, nothing written" "1|" "$RC|$WRITES"
  has "$script: $what: says so" "$message" "$ERR"
done <<'TABLE'
close|migrated|10|60|a closed target|60.*not OPEN
pre|migrated|10|60|a closed target|60.*not OPEN
close|migrated|60|20|a closed source|60.*not OPEN
pre|migrated|60|20|a closed source|60.*not OPEN
close|cancelled|60||a closed cancelled source|60.*not OPEN
pre|cancelled|60||a closed cancelled source|60.*not OPEN
close|migrated|10||no target|--into
pre|migrated|10||no target|--into
close|cancelled|10|20|a target for cancelled|--into
close|cancelled|75||an unreadable cancelled source|75
TABLE
case_end

# Without any answer the script knows neither the state nor the labels, so either stop is right.
case_begin "an-unreadable-issue-stops-the-close" "bin/github-issues/lib/not-planned-close.sh"
for row in "close 10 75" "close 75 20" "pre 10 75" "pre 75 20"; do
  read -r script number into <<<"$row"
  run "$script" migrated "$number" "$into"
  case "$RC" in 1 | 3) pass "$row: stopped" ;; *) fail "$row: stopped" "rc=$RC" ;; esac
  has "$row: names the issue" "#75\\b" "$ERR"
  check "$row: nothing written" "" "$WRITES"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
