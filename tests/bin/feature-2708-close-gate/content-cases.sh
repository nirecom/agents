# shellcheck shell=bash
# Tests: bin/sweep-issues/close-batch.sh
# Tags: sweep, issues, user-block, scope:issue-specific, TL2
# What ends up in the parent, the issue and the posted comments.
# lang-check: ignore -- the Japanese comment headings are the product output under test.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2708-close-gate" ] || { echo "run through the feature-2708-close-gate entry" >&2; exit 1; }

# comments_of <N> — every comment of the issue, joined.
comments_of() { cat "$SCN/issues/$1/comments/"* 2>/dev/null; }

in_scenario parent
issue_state "a tier-1 child closes with its parent updated (#51)" 51 CLOSED
ok "the parent was edited by someone else after the claim (#61)" test -e "$SCN/hook-51"
check_eq "the parent keeps the row added after the approval (#61)" \
  "- [x] #51 / - [ ] another row / - [ ] added after the approval" "$(issue_field 61 body | tr -d '\r' | paste -sd '~' | sed 's/~*$//; s#~# / #g')"
issue_state "a child of a meta parent closes (#52)" 52 CLOSED
ok "a meta parent is not written (#62)" no_writes_for 62
issue_state "a child of a parent with a user block closes (#53)" 53 CLOSED
ok "a parent with a user block is not written (#63)" no_writes_for 63
ok "the parent left as it was is reported (#53)" out_has '^NOTE: issue=53 parent=63 checkbox not updated \(user-block\)$'
issue_state "a tier-1 child without a parent and without a verification_level key closes (#54)" 54 CLOSED

in_scenario merge
issue_state "the migrated candidate is the one closed (#91)" 91 CLOSED
ok "the close helper is given the target of the claim (#91 into #94)" wrote '^gh issue comment 91 .*work continues in #94\.'
ok "the closed issue gets the migrated label (#91)" wrote '^gh issue edit 91 --add-label status:migrated'
issue_state "the merge target stays open (#94)" 94 OPEN
ok "the merge target is not written (#94)" no_writes_for 94
ok "the migrated candidate is removed (#91)" candidate_gone 91

in_scenario content
issue_state "an issue with a user block closes (#81)" 81 CLOSED
check_eq "its body is unchanged (#81)" $'this is a dummy issue 81\n<user>\nprivate words of the owner\n</user>' "$(issue_field 81 body)"
check_eq "its title is unchanged (#81)" "fixture issue 81" "$(issue_field 81 title)"
ok "its rationale was posted (#81)" grep -q "closing note 81" <<<"$(comments_of 81)"
ok "nothing sent out holds the words of the block (#81)" not_wrote "private words"

ok "a user block in a comment stops the rewrite (#82)" no_writes_for 82
check_eq "its title is unchanged (#82)" "fix bin/old-tool.sh" "$(issue_field 82 title)"
last_failure "a candidate that is display-only at the claim" 82
candidate_is "the recorded reason names the block (#82)" 82 true 'c.last_failure.reason.includes("user-block")'
ok "it is counted as pending, and the issues edited but left open as edited (#82, #83 to #85)" \
  out_has '^SUMMARY: closed=1 edited=3 skipped=0 partial=0 pending=1 stale=0 kept=0$'

check_eq "the title is rewritten (#83)" "fix bin/new-tool.sh today" "$(issue_field 83 title)"
check_eq "the body is rewritten and the removed path stays (#83)" "run bin/new-tool.sh, then bin/gone-tool.sh" "$(issue_field 83 body | head -n 1)"
note="$(node -e 'process.stdout.write(String(require(process.argv[1]).UPDATED_NOTE))' "$SHADOW/bin/sweep-issues/rewrite-paths.js" 2>/dev/null)"
check_eq "the last line of the body is the note (#83)" "${note:-the note of rewrite-paths.js}" "$(issue_field 83 body | grep . | tail -n 1)"
check_eq "title and body go out in one edit (#83)" 1 "$(writes_for 83 | grep -c '^gh issue edit 83 ')"
ok "a path that remains is reported as a partial update (#83)" out_has '^PARTLY-REWRITTEN: issue=83 remaining=1$'
issue_state "a rewritten issue stays open (#83)" 83 OPEN
ok "nothing remains, so the update is complete (#84)" out_has '^REWRITTEN: issue=84$'
check_eq "the complete rewrite reached the body (#84)" "run bin/new-tool.sh now" "$(issue_field 84 body | head -n 1)"

ok "scope-reduce is reported and left open (#85)" out_has '^SCOPE-REDUCED: issue=85 \(left open\)$'
issue_state "scope-reduce leaves the issue open (#85)" 85 OPEN
check_eq "the comment lists the done part, then the remaining part (#85)" "## 済 part one ## 残 part two" \
  "$(comments_of 85 | grep -oE '^## (済|残)|part (one|two)' | paste -sd ' ')"
