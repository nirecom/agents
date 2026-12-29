#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/fallback-input.sh, bin/lib/codex-review-loop/fallback-coverage.sh
# Tags: TL2, scope:issue-specific, issue-3373, codex-review-loop, cc-fallback, review-baseline, security-code, dropped-pending, pwsh-not-required
# #3373 Step 10: a security-code fallback round from the brief to the record; only what was reviewed becomes the reviewed version.
# TL3 gap: no real security-scanner subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"

# The shared start: two files in two groups, briefed.
new_run security-code src/alpha.sh src/beta.sh
gate seed review_security >/dev/null  # before round 1: a state written after it would start the rounds anew
brief 2
A_GROUP="$(group_with 'echo alpha 1')"
snap briefed

case_begin "a-round-with-one-lost-group-records-only-the-reviewed-file" "bin/lib/codex-review-loop/baseline-pass.sh"
clean "$A_GROUP"
settle PARTIAL
# The caller's own label is wrong on purpose: the settled run decides.
enter COMPLETE
assert_eq "nothing is open, so the partial round ends 0 ($ERR)" "0" "$RC"
assert_eq "the round counts once" "1" "$(rounds)"
assert_eq "the lost group's file is Dropped" "state=pending path=src/beta.sh" "$(dropped)"
assert_eq "alpha reviewed, beta not" "yes no" "$(reviewed src/alpha.sh) $(reviewed src/beta.sh)"
assert_match "the note names the unreviewed file" 'REVIEW_LOOP_NOTE: unreviewed=1 .*src/beta\.sh' "$OUT"
assert_eq "the merged report is kept as the raw answer" "$(cat "${MERGED:-/nonexistent}" 2>/dev/null)" "$(cat "$PLANS/$SID-security-code-fallback-raw.md" 2>/dev/null || echo missing)"
assert_eq "the commit stays blocked" "blocked" "$(gate gate review_security)"
case_end

case_begin "the-next-input-holds-only-the-unreviewed-file" "bin/lib/codex-review-loop/fallback-input.sh"
brief 1
assert_eq "the round moved by one" "2" "$(value FALLBACK_ROUND)"
assert_eq "beta is shown again" "0" "$(group_with 'echo beta 1')"
assert_eq "alpha is not shown again" "" "$(group_with 'echo alpha 1')"
case_end

case_begin "a-group-that-always-fails-ends-in-one-accept" "bin/lib/codex-review-loop/fallback-coverage.sh"
# This is the extra delta round: the last round ended 0 and one file is left. It edits alpha too.
edit src/alpha.sh second 4  # with the 8 lines it replaces, still under the 20 of a group
brief 2
clean "$(group_with 'echo second 1')"
settle PARTIAL
enter
assert_eq "the extra round without a concern ends 0 ($ERR)" "0" "$RC"
assert_contains "the row is the extra-delta" '"scope":"extra-delta"' "$(tail -n 1 "$STATE/$SID.control/$FORMAT-review-rounds.jsonl" 2>/dev/null)"
assert_eq "the rest is reviewed, the lost file is not" "yes no" "$(reviewed src/alpha.sh) $(reviewed src/beta.sh)"
loop --fallback-brief
assert_eq "no further round is offered" "2" "$RC"
assert_eq "the file is still Dropped" "state=pending path=src/beta.sh" "$(dropped)"
assert_eq "one accept is applied" "applied" "$(gate accept review_security)"
assert_eq "after it the commit is open" "open" "$(gate gate review_security)"
case_end

case_begin "a-complete-run-is-recorded-whatever-label-the-caller-gives" "bin/lib/codex-review-loop/baseline-pass.sh"
back briefed
clean_all
settle COMPLETE
# An edit after the settle was in nobody's input; the settled run still stands and the next delta shows the edit.
edit src/beta.sh later 4
enter ABSENT
assert_eq "the complete run approves ($ERR)" "0" "$RC"
assert_eq "alpha is reviewed, the later beta is not" "yes no" "$(reviewed src/alpha.sh) $(reviewed src/beta.sh)"
brief 1
assert_eq "the later edit is in the next input" "0" "$(group_with 'echo later 1')"
case_end

case_begin "a-round-nobody-reviewed-drops-the-change-but-not-a-merged-in-file" "bin/lib/codex-review-loop/baseline-pass.sh"
new_run security-code src/alpha.sh src/beta.sh
incoming incoming.txt
brief 2
settle ABSENT
snap absent
enter
assert_eq "another round is left" "1 1" "$RC $(rounds)"
assert_eq "both own files are Dropped, the merged-in one is not" "state=pending path=src/alpha.sh path=src/beta.sh" "$(dropped)"
assert_eq "no version is recorded" "no" "$(version_kept)"
assert_contains "the brief's version is cleared" "sent=0" "$(bl sent-show)"
back absent
CAP=1
enter
assert_eq "in the last round it escalates, without any concern" "2 " "$RC $(concerns)"
case_end

finish
