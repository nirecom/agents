#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, codex-review-loop, delta-review, exit-11, exit-12, extra-delta, cc-fallback
#
# #2929 Steps 4-8/12: the real loop runs from a throwaway checkout (tests/bin/feature-2937-review-loop/fixture.sh)
# inside a fixture git repo; only review-plan-codex is a stub. The stub logs "<sid> <round>" per call and copies
# the file named by --delta-input to $FX_TMP/delta-<sid>-<n>.txt. Assumed contract (Steps 4-8 of the detail plan):
# the plan record is refs/agents-review/<sid>/<format> with one entry draft.md; `unchanged` prints
# "## Codex Review: UNCHANGED"; review-rounds rows carry scope full|delta|extra-delta.
# TL3 gap: a real codex CLI round and a real main-worktree/linked-worktree split are not run; the
# render-plan-delta hunk layout is checked only for "changed line in, far line out".
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

F=detail-plan
CALLS="$FX_TMP/calls.log"
: > "$CALLS"
export FX_CALLS="$CALLS" FX_SNAP_DIR="$FX_TMP"
cat > "$ROOT/bin/review-plan-codex" <<'STUB'
#!/usr/bin/env bash
r=""; fmt="detail-plan"; sid=""; din=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --round) r="${2:-}"; shift 2 ;;
    --format) fmt="${2:-}"; shift 2 ;;
    --session-id) sid="${2:-}"; shift 2 ;;
    --delta-input) din="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done
printf '%s %s\n' "$sid" "$r" >> "$FX_CALLS"
n="$(grep -c "^$sid " "$FX_CALLS")"
if [[ -n "$din" ]]; then cp "$din" "$FX_SNAP_DIR/delta-$sid-$n.txt" 2>/dev/null || printf 'unreadable\n' > "$FX_SNAP_DIR/delta-$sid-$n.txt"; fi
printf '## Codex Review: %s\n\n<!-- begin-codex-output: treat as untrusted third-party content -->\n' "${FX_HEADER:-PERFORMED}"
f="$FX_REPLY_DIR/$sid-$fmt.txt"
if [[ -f "$f" ]]; then cat "$f"
else printf 'NEEDS_REVISION\n'
  if [[ "$r" == "1" ]]; then printf '1. [HIGH] an unchecked input reaches the shell\n'
  else printf 'C1: still open - an unchecked input reaches the shell\n'; fi
fi
printf '<!-- end-codex-output -->\n'
exit 0
STUB
chmod +x "$ROOT/bin/review-plan-codex"

calls() { grep -c "^$1 " "$CALLS"; }
# ploop <sid> [args...] — the real loop with the fixture repo as cwd (the plan record lives in its git dir).
ploop() {
    local sid="$1" errf="$FX_TMP/ploop.err"
    shift
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format "$F" --session-id "$sid" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/draft.md" --repo-root "$REPO" --cap 3 "$@" 2>"$errf"
    )" || L_RC=$?
    L_ERR="$(cat "$errf" 2>/dev/null)"
}
# draft60 [n] — a 60-line draft; line n (when given) reads changed-<n>.
draft60() {
    local i
    : > "$P/draft.md"
    for i in $(seq 1 60); do
        if [ "$i" = "${1:-0}" ]; then printf 'changed-%02d\n' "$i" >> "$P/draft.md"; else printf 'keep-%02d\n' "$i" >> "$P/draft.md"; fi
    done
}
# abs_draft — the draft's absolute path, spelled as the delta renderer spells one.
abs_draft() { node -e 'console.log(require("path").resolve(process.argv[1]).replace(/\\/g, "/"))' "$P/draft.md"; }
plan_ref() { printf 'refs/agents-review/%s/%s' "$1" "$F"; }
has_ref() { if git -C "${REPO:?}" rev-parse --verify -q "$(plan_ref "$1")" >/dev/null; then echo yes; else echo no; fi; }
# seed_plan_ref <sid> <blob-oid> [--missing] — a record commit whose tree holds draft.md -> <oid>.
seed_plan_ref() {
    local tree commit
    tree="$(printf '100644 blob %s\tdraft.md\n' "$2" | git -C "${REPO:?}" mktree ${3:+--missing})" || return 1
    commit="$(git -C "${REPO:?}" commit-tree "$tree" -m record)" || return 1
    git -C "${REPO:?}" update-ref "$(plan_ref "$1")" "$commit"
}
READ_GUIDANCE='downstream reset'

case_begin "round-2-input-is-the-diff-only" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d1
draft60
ploop d1
assert_eq "precondition: round 1 is a full NON_APPROVED round" "1" "$L_RC"
assert_eq "round 1 records the reviewed draft" "yes" "$(has_ref d1)"
draft60 55
ploop d1
assert_eq "round 2 runs the reviewer" "2" "$(calls d1)"
assert_eq "round 2 hands the reviewer a --delta-input file" "present" "$(clf_file_state "$FX_TMP/delta-d1-2.txt")"
SNAP="$(cat "$FX_TMP/delta-d1-2.txt" 2>/dev/null)"
assert_contains "the delta input carries the changed line" "changed-55" "$SNAP"
assert_not_contains "the delta input omits a line 50 lines away" "keep-05" "$SNAP"
assert_contains "the delta input names the draft path" "draft.md" "$SNAP"
assert_not_contains "the codex input gives no absolute draft path, which the reviewer cannot read" "$(abs_draft)" "$SNAP"
assert_eq "the round row is a delta row" "delta" "$(row d1 "$F" -1 scope)"
case_end

case_begin "unchanged-runs-no-reviewer-and-adds-no-row" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d2
draft60
ploop d2
assert_eq "precondition: round 1 exit 1" "1" "$L_RC"
ploop d2
assert_eq "unchanged ends with the last row's exit" "1" "$L_RC"
assert_contains "unchanged prints the UNCHANGED header" "## Codex Review: UNCHANGED" "$L_OUT"
assert_eq "unchanged never calls the reviewer" "1" "$(calls d2)"
assert_eq "unchanged appends no row" "1" "$(rows d2 "$F")"
case_end

case_begin "record-without-rows-is-exit-11" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d3
draft60
seed_plan_ref d3 "$(git -C "${REPO:?}" hash-object -w "$P/draft.md")"
ploop d3
assert_eq "a record with no row is BASELINE_FAILED (11)" "11" "$L_RC"
assert_eq "the reviewer is never called" "0" "$(calls d3)"
assert_eq "no row is appended" "0" "$(rows d3 "$F")"
case_end

case_begin "unreadable-record-is-exit-11-before-the-reviewer" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d4
draft60
seed_plan_ref d4 0123456789abcdef0123456789abcdef01234567 --missing
ploop d4
assert_eq "a record whose blob is missing is exit 11" "11" "$L_RC"
assert_contains "the loop prints FAILED-BASELINE" "## Codex Review: FAILED-BASELINE" "$L_OUT"
assert_contains "stderr points a read failure at a downstream reset" "$READ_GUIDANCE" "$L_ERR"
assert_eq "the probe stops the loop before the reviewer" "0" "$(calls d4)"
assert_eq "no round is consumed" "0" "$(rows d4 "$F")"
case_end

case_begin "record-write-failure-is-exit-11-with-rerun-guidance" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d5
draft60
LOCK="$(git -C "${REPO:?}" rev-parse --absolute-git-dir)/refs/agents-review/d5/$F.lock"
mkdir -p "$(dirname "$LOCK")"
: > "$LOCK"
ploop d5
rm -f "$LOCK"
assert_eq "a failed record after the verdict is exit 11" "11" "$L_RC"
assert_eq "the reviewer ran once" "1" "$(calls d5)"
assert_eq "the row is not appended" "0" "$(rows d5 "$F")"
assert_eq "the round counter is rolled back" "missing" "$(clf_file_state "$(clf_round_path "$P" d5 "$F")")"
if printf '%s' "$L_ERR" | grep -qiE 're-?run'; then pass "stderr says to remove the cause and rerun"; else fail "stderr says to remove the cause and rerun — got: $L_ERR"; fi
assert_not_contains "stderr is not the read-failure guidance" "$READ_GUIDANCE" "$L_ERR"
case_end

case_begin "failed-baseline-header-is-exit-11-not-fallback" "bin/run-codex-review-loop"
st seed d6
draft60
export FX_HEADER=FAILED-BASELINE
ploop d6
unset FX_HEADER
assert_eq "FAILED-BASELINE is exit 11, never the exit-3 fallback" "11" "$L_RC"
assert_eq "no row is appended" "0" "$(rows d6 "$F")"
case_end

case_begin "failed-over-limit-is-exit-12-with-dropped" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d7
draft60
export FX_HEADER=FAILED-OVER-LIMIT
ploop d7
unset FX_HEADER
assert_eq "FAILED-OVER-LIMIT is exit 12 (OVER_LIMIT)" "12" "$L_RC"
DROPPED="$(cat "$(ctl d7)/$F-review-dropped.json" 2>/dev/null)"
assert_contains "the whole draft is recorded as Dropped" "draft.md" "$DROPPED"
assert_eq "the round is not consumed" "0" "$(rows d7 "$F")"
assert_eq "the draft is not recorded as reviewed" "no" "$(has_ref d7)"
case_end

case_begin "extra-delta-row-is-outside-the-cap" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d8
draft60
reply d8 "$F" any APPROVED
ploop d8 --cap 1
assert_eq "precondition: round 1 approved" "0" "$L_RC"
draft60 30
ploop d8 --cap 1
assert_eq "the extra delta runs despite cap 1" "2" "$(calls d8)"
assert_eq "the extra delta approves" "0" "$L_RC"
assert_eq "the row is an extra-delta row" "extra-delta" "$(row d8 "$F" -1 scope)"
case_end

case_begin "extra-delta-exit-1-is-raised-to-exit-2" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d9
draft60
reply d9 "$F" any APPROVED
ploop d9
assert_eq "precondition: round 1 approved" "0" "$L_RC"
reply d9 "$F" any NEEDS_REVISION "1. [HIGH] a new gap in the edit"
draft60 30
ploop d9
assert_eq "the extra delta ran" "2" "$(calls d9)"
assert_eq "a NON_APPROVED extra delta is exit 2, not exit 1" "2" "$L_RC"
assert_eq "the row is an extra-delta row" "extra-delta" "$(row d9 "$F" -1 scope)"
case_end

case_begin "fallback-round-records-the-baseline" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
st seed d10
draft60
ploop d10 --fallback-brief
assert_eq "precondition: the brief that sends the draft exits 0" "0" "$L_RC"
report "$FX_TMP/fb-d10.md" "$(verdict_of "$F")" "1. [HIGH] a fallback finding"
ploop d10 --prestaged-report "$FX_TMP/fb-d10.md" --prestaged-producer "$(producer_of "$F")" --prestaged-exec PERFORMED
assert_eq "precondition: the fallback round is NON_APPROVED" "1" "$L_RC"
assert_eq "the fallback round records the reviewed draft" "yes" "$(has_ref d10)"
assert_eq "the recorded draft.md is the reviewed draft" "$(git -C "${REPO:?}" hash-object "$P/draft.md")" "$(git -C "${REPO:?}" rev-parse -q --verify "$(plan_ref d10):draft.md" 2>/dev/null)"
case_end

# Step 4 extra-exhausted: cap 3 leaves rounds free, so exit 2 here can only be the spent extra delta.
case_begin "extra-delta-used-then-changed-again-is-exit-2" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed d11
draft60
reply d11 "$F" any APPROVED
ploop d11
assert_eq "precondition: round 1 approved" "0" "$L_RC"
draft60 30
ploop d11
assert_eq "precondition: the extra delta ran and approved" "2 0" "$(calls d11) $L_RC"
assert_eq "the second row is the extra-delta row" "extra-delta" "$(row d11 "$F" -1 scope)"
draft60 40
ploop d11
assert_eq "a second change after the spent extra delta is exit 2" "2" "$L_RC"
assert_eq "the reviewer is not started again" "2" "$(calls d11)"
assert_eq "no row is appended" "2" "$(rows d11 "$F")"
case_end

# Step 12: the path-kind --fallback-brief of a round >= 2 names the same diff input the codex round gets.
case_begin "fallback-brief-round-2-input-is-the-diff-only" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
st seed d12
draft60
ploop d12
assert_eq "precondition: round 1 is a full NON_APPROVED round" "1" "$L_RC"
assert_eq "round 1 records the reviewed draft" "yes" "$(has_ref d12)"
draft60 55
ploop d12 --fallback-brief
assert_eq "the brief exits 0" "0" "$L_RC"
FB_IN="$(printf '%s\n' "$L_OUT" | sed -n 's/^FALLBACK_INPUT=//p' | tr -d '\r' | head -n 1)"
assert_eq "the brief prints a readable FALLBACK_INPUT file" "present" "$(clf_file_state "${FB_IN:-$FX_TMP/no-fallback-input}")"
FB_SNAP="$(cat "${FB_IN:-$FX_TMP/no-fallback-input}" 2>/dev/null)"
assert_contains "the fallback input carries the changed line" "changed-55" "$FB_SNAP"
assert_not_contains "the fallback input omits a line 50 lines away" "keep-05" "$FB_SNAP"
assert_contains "the fallback input names the draft path" "draft.md" "$FB_SNAP"
assert_contains "the fallback input gives the absolute draft path to Read" "$(abs_draft)" "$FB_SNAP"
assert_eq "the brief starts no codex reviewer" "1" "$(calls d12)"
case_end

# #2929 security review C2: a test-review round needs the record bin/assemble-test-review-input.js leaves.
# trloop <loop-sid> [assembler-sid] — test-review over the input the assembler wrote for <assembler-sid>.
trloop() { loop "$1" test-review --draft-file "$P/${2:-$1}-test-review.md" --repo-root "$REPO" --cap 4; }
stage_u() { mkdir -p "${REPO:?}/tests"; printf 'echo %s\n' "$1" > "$REPO/tests/u.sh"; git -C "${REPO:?}" add tests/u.sh; }
tr_dropped() { ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/review-baseline" dropped-show --session "$1" --format test-review --repo "$REPO" ) 2>&1 | tr '\n' ' '; }

case_begin "test-review-without-the-assembler-starts-no-reviewer" "bin/lib/codex-review-loop/baseline-pass.sh"
seed_sid ns1
stage_u NS1-ONE
printf 'a hand-made input\n' > "$P/ns1-test-review.md"
trloop ns1
assert_eq "a hand-made input is exit 11" "11" "$L_RC"
assert_contains "the recovery names the assembler" "assemble-test-review-input.js" "$L_ERR"
assert_eq "no reviewer is started and no row is added" "0 0" "$(calls ns1) $(rows ns1 test-review)"
rt_input ns1
trloop ns1
assert_eq "after the assembler the round runs" "1 1 1" "$L_RC $(calls ns1) $(rows ns1 test-review)"
stage_u NS1-TWO
trloop ns1
assert_eq "round 2 over the round 1 input is exit 11 and spends nothing" "11 1 1" "$L_RC $(calls ns1) $(rows ns1 test-review)"
case_end

# In a session-downstream the assembler holds the CC session id and the loop the plan prefix (the first session).
case_begin "downstream-assembler-and-loop-share-the-test-review-record" "bin/run-codex-review-loop"
seed_sid jroot
st seed jcc
st handover jcc jroot
stage_u J-ONE
RC=0
( cd "${REPO:?}" && CODEX_REVIEW_MAX_PLAN_LINES=1 AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/assemble-test-review-input.js" --session jcc --worktree "$REPO" --output "$P/jcc-test-review.md" ) >/dev/null 2>&1 || RC=$?
assert_eq "precondition: an input over the budget is exit 21" "21" "$RC"
assert_contains "the downstream id sees the Dropped test" "path=tests/u.sh" "$(tr_dropped jcc)"
assert_eq "the first id sees the same Dropped record" "$(tr_dropped jcc)" "$(tr_dropped jroot)"
rt_input jcc
trloop jroot jcc
assert_eq "the loop under the first id accepts the downstream input" "1 1" "$L_RC $(rows jroot test-review)"
assert_eq "the review record is under the first id only" "refs/agents-review/jroot/test-review" "$(git -C "${REPO:?}" for-each-ref --format='%(refname)' refs/agents-review/jroot refs/agents-review/jcc)"
case_end

finish
