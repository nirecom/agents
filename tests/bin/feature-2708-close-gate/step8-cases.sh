# shellcheck shell=bash
# Tests: bin/sweep-issues/close-batch.sh
# Tags: sweep, issues, approval, recovery, scope:issue-specific, TL2
# The state a candidate ends in, one block per row of the Step 8 table. Row 1 and row 8 are in
# zero-write-cases.sh (#21, #22, #24 and #16, #17).
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2708-close-gate" ] || { echo "run through the feature-2708-close-gate entry" >&2; exit 1; }

# last_failure <label> <N> — the candidate went back to the approval list with a reason and a count.
last_failure() {
  candidate_is "$1: returns to pending (#$2)" "$2" pending
  candidate_is "$1: the reason and the count are kept (#$2)" "$2" "true 1" \
    '`${Boolean(c.last_failure && c.last_failure.reason)} ${c.last_failure && c.last_failure.count}`'
}

in_scenario step8a
for pair in "32:the issue changed" "33:the operation does not match the category"; do
  number="${pair%%:*}"
  ok "row 2: ${pair#*:}, the candidate is dropped (#$number)" candidate_gone "$number"
  ok "row 2: ${pair#*:}, no write (#$number)" no_writes_for "$number"
  issue_state "row 2: ${pair#*:}, the issue stays open (#$number)" "$number" OPEN
done
last_failure "row 3, the guard refuses the text" 34
ok "row 3: a refusal writes nothing (#34)" no_writes_for 34
ok "row 4: the first write was attempted (#35)" wrote '^gh issue comment 35 '
last_failure "row 4, the first write fails and nothing changed" 35
candidate_is "row 5: the first write fails and the issue changed (#36)" 36 partial
candidate_is "row 6: the second write fails (#37)" 37 partial
candidate_is "row 6: the last finished step is recorded (#37)" 37 "rationale comment" "c.execution.last_step"
issue_state "row 6: the issue stays open (#37)" 37 OPEN
issue_state "row 7: only the WIP clear fails, the issue is closed (#31)" 31 CLOSED
ok "row 7: the WIP clear was attempted (#31)" wrote '^helper wip-state clear 31'
ok "row 7: the candidate is removed (#31)" candidate_gone 31
ok "row 7: the failed WIP clear is a warning (#31)" grep -qhE '^WARNING: issue=31 ' "$SCN/out" "$SCN/err"
ok "failures of single issues leave exit 0" grep -qx 0 "$SCN/rc"
ok "the summary counts each candidate once (#31 to #37)" out_has '^SUMMARY: closed=1 edited=0 skipped=0 partial=2 pending=2 stale=2 kept=0$'

present_out="$(cd "$TMPDIR_BASE" && AGENTS_MAIN_ROOT="$SHADOW" F2708_SCN="$SCN" run_with_timeout 60 node "$SHADOW/bin/sweep-issues/pipeline.js" \
  present --repo "$SLUG" --repo-root "$REPO" --session "$SID" --store-dir "$SCN/store" 2>"$SCN/present-err")"
asked="$(grep -E '^QUESTION: ' <<<"$present_out")"
if grep -qE '[= ]35( |$)' <<<"$asked"; then pass "a failed write is offered again (#35, control)"; else fail "a failed write is offered again (#35, control)" "asked=[$asked]"; fi
if [ -n "$asked" ] && ! grep -qE '[= ]34( |$)' <<<"$asked"; then
  pass "a candidate that keeps being refused is not offered (#34)"
else
  fail "a candidate that keeps being refused is not offered (#34)" "asked=[$asked]"
fi

in_scenario step8b
candidate_is "row 5: the first write fails and the issue cannot be read again (#38)" 38 partial
ok "row 4: the parent update was attempted (#40)" wrote '^gh issue edit 41 '
last_failure "row 4, the parent update fails and nothing changed" 40
candidate_is "row 5: the parent update fails and the parent changed (#42)" 42 partial
candidate_is "the run adds no verification_level key to a tier-1 candidate (#42)" 42 false '"verification_level" in c'
ok "a failed parent update stops the close (#40, #42)" no_writes_for '(40|42)'
issue_state "a candidate whose test passes on main is closed (#44, control)" 44 CLOSED
ok "row 2: a child reopened after the approval drops the tier-1 candidate (#45)" candidate_gone 45
ok "row 2: a child reopened after the approval, no write (#45)" no_writes_for 45
ok "the summary counts each candidate once (#38 to #45)" out_has '^SUMMARY: closed=1 edited=0 skipped=0 partial=2 pending=1 stale=1 kept=0$'
