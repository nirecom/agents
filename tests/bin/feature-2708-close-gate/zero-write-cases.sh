# shellcheck shell=bash
# Tests: bin/sweep-issues/close-batch.sh
# Tags: sweep, issues, approval, scope:issue-specific, TL2
# Candidates that must not be written to. Each "no write" is read from a log that also holds the
# writes of an approved candidate of the same run (#19, #23, #72).
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2708-close-gate" ] || { echo "run through the feature-2708-close-gate entry" >&2; exit 1; }

# untouched <label> <N> <control N> — no write names N, N stays open, and the control was closed.
untouched() {
  if wrote "^gh issue close $3( |\$)" && no_writes_for "$2" && [ "$(issue_field "$2" state)" = OPEN ]; then
    pass "$1"
  else
    fail "$1" "control #$3 writes: $(writes_for "$3" | wc -l), #$2 writes: $(writes_for "$2" | head -n 1) $(kit_context)"
  fi
}

in_scenario idle
issue_state "control: an approved candidate is closed" 19 CLOSED
while IFS='|' read -r number name state; do
  [ -n "$number" ] || continue
  untouched "no write: $name (#$number)" "$number" 19
  candidate_is "the state of $name (#$number)" "$number" "$state"
done <<'TABLE'
10|a partial candidate|partial
11|a candidate nobody approved|pending
12|a declined candidate|declined
13|a tier-1 candidate nobody approved|pending
14|a candidate another session approved|approved
15|an approval left for five hours|pending
16|a run that died before its first write|pending
17|a run that died after its first write|partial
18|a declined tier-1 candidate|declined
TABLE
candidate_is "a tier-1 candidate has no verification_level key (#13)" 13 false '"verification_level" in c'
candidate_is "a semantic candidate has one (#11, control)" 11 deep "c.verification_level"
while IFS='|' read -r number name reason; do
  [ -n "$number" ] || continue
  untouched "no write: $name (#$number)" "$number" 19
  candidate_is "back to pending without its approval: $name (#$number)" "$number" "pending $reason null null" \
    '`${c.state} ${c.last_failure && c.last_failure.reason} ${c.owner} ${c.approved_parent}`'
  ok "the reason is printed: $name (#$number)" out_has "^RETURNED: issue=$number reason=$reason "
done <<'TABLE'
101|another parent since the approval|parent-changed
102|the parent was removed since the approval|parent-changed
103|an approval without a record of the parent|parent-changed
104|the same parent, whose checkbox was not to be ticked|parent-changed
105|the text to post cannot be written|post-file-failed
106|the re-check fails halfway|recheck-failed
TABLE
ok "a parent the approval did not show is not written (#111)" no_writes_for 111
ok "a parent shown as left alone is not written (#114)" no_writes_for 114

# The parent changes after the claim, so only the real parent-body-update.sh can notice. The state the
# candidate ends in belongs to feature-2708-survey-flow.
in_scenario swap
while IFS='|' read -r number name parents; do
  [ -n "$number" ] || continue
  ok "the parent was changed after the claim (#$number)" test -e "$SCN/hook-$number"
  untouched "no comment, close or sentinel: $name (#$number)" "$number" 58
  ok "no parent is written: $name (#$number)" no_writes_for "$parents"
  ok "the parent update is the step that failed: $name (#$number)" out_has "^WRITE-FAILED: issue=$number step=G parent-body-update\$"
  ok "it is settled as a failed write with no finished step: $name (#$number)" \
    out_has "^SETTLED: issue=$number state=[a-z]+ last_step=none reason=write-failed\$"
done <<'TABLE'
55|another parent since the claim|(65|66)
56|no parent since the claim|67
TABLE

in_scenario dryrun
ok "a dry run lists what is approved (#121, control)" out_has '^DRY-RUN: issue=121 operation=cancelled$'
check_eq "a dry run changes nothing in the store, expired approvals included (#121 to #124)" "" \
  "$(diff -r "$SCN/store-before" "$SCN/store" 2>&1)"
check_eq "a dry run writes nothing to GitHub" "rc=0 writes=0" "rc=$(cat "$SCN/rc") writes=$(wc -l <"$SCN/writes.log" | tr -d ' ')"

in_scenario offmain
issue_state "control: a candidate that rests on the issue alone is closed" 23 CLOSED
while IFS='|' read -r number name; do
  [ -n "$number" ] || continue
  untouched "origin/main has moved, no write: $name (#$number)" "$number" 23
  candidate_is "Step 8 row 1: $name stays approved (#$number)" "$number" approved
done <<'TABLE'
21|resting on a passing local test
22|resting on a commit
24|resting on moved paths
TABLE
ok "off main the reported test is not run" test ! -e "$REPO/ran-off"
ok "on main the reported test is run (control)" test -e "$REPO/ran-on"
ok "the kept candidates are counted" out_has '^SUMMARY: closed=1 edited=0 skipped=0 partial=0 pending=0 stale=0 kept=3$'

in_scenario merge
untouched "no write: the merge target changed after the approval (#92)" 92 91
ok "a changed merge target drops the candidate (#92)" candidate_gone 92
ok "the changed merge target is not written either (#95)" no_writes_for 95
ok "one migrated closed, one stale" out_has '^SUMMARY: closed=1 edited=0 skipped=0 partial=0 pending=0 stale=1 kept=0$'

# Refused after the claim, each for its own reason; #110 comes last and is still closed.
in_scenario metatarget
while IFS='|' read -r number reason name; do
  [ -n "$number" ] || continue
  untouched "refused, no write: $name (#$number)" "$number" 110
  candidate_is "back to pending with its own reason: $name (#$number)" "$number" "pending $reason null" \
    '`${c.state} ${c.last_failure && c.last_failure.reason} ${c.execution}`'
  ok "it is settled without a finished step: $name (#$number)" \
    out_has "^SETTLED: issue=$number state=pending last_step=none reason=$reason\$"
done <<'TABLE'
93|migrated-target|a meta target
98|precondition|a target that closed after the claim
100|guard-refused|a text the guard refuses after the claim
TABLE
ok "the three are counted, and the next one ran" out_has '^SUMMARY: closed=1 edited=0 skipped=0 partial=0 pending=3 stale=0 kept=0$'

in_scenario parent
ok "the revision was changed after the claim" test -e "$SCN/hook-71"
untouched "no write: the revision differs when the writes would start (#71)" 71 72
candidate_is "a candidate taken over is left as it was (#71)" 71 "executing null null" \
  '`${c.state} ${c.execution.write_started_at} ${c.last_failure}`'
check_eq "the new revision in the store is not touched (#71)" taken-over \
  "$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).issues["71"].revision)' "$STORE/state.json" 2>/dev/null)"
ok "a candidate taken over is counted as stale (#71)" out_has '^SUMMARY: closed=5 edited=0 skipped=0 partial=0 pending=0 stale=1 kept=0$'
