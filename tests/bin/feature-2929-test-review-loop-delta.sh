#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, codex-review-loop, delta-review, test-review, index-blob
#
# #2929 security review: test-review records the index blobs the real RT-2 assemble
# (bin/assemble-test-review-input.js) sent, so an unedited re-run is UNCHANGED and uses no round, a staged edit
# is a delta round, and a deleted test leaves the record. The real loop runs from a throwaway checkout
# (tests/bin/feature-2937-review-loop/fixture.sh); only review-plan-codex is a stub that logs "<sid> <round>".
# Split from feature-2929-run-loop-delta.sh to keep each file inside the test-time budget.
# Step 19 cases: a Dropped input is sent again while a round is left, and forgotten once it matches the record.
# TL3 gap: no real codex CLI round; the reviewer verdict is the stub's reply file or NEEDS_REVISION.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

CALLS="$FX_TMP/calls.log"
: > "$CALLS"
export FX_CALLS="$CALLS" FX_SNAP_DIR="$FX_TMP"
FX_READ_LOG_JS="$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/stub-read-log.js")"
export FX_READ_LOG_JS
cat > "$ROOT/bin/review-plan-codex" <<'STUB'
#!/usr/bin/env bash
r=""; sid=""; fmt="detail-plan"; din=""; rlog=""; targets=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --targets) targets="${2:-}"; shift 2 ;;
    --read-log-out) rlog="${2:-}"; shift 2 ;;
    --round) r="${2:-}"; shift 2 ;;
    --format) fmt="${2:-}"; shift 2 ;;
    --session-id) sid="${2:-}"; shift 2 ;;
    --delta-input) din="${2:-}"; shift 2 ;;
    --input) cp "${2:-}" "$FX_SNAP_DIR/input.txt"; shift 2 ;;
    *) shift ;;
  esac
done
printf '%s %s\n' "$sid" "$r" >> "$FX_CALLS"
rm -f "$FX_SNAP_DIR/delta-$sid.txt"
if [[ -n "$din" ]]; then cp "$din" "$FX_SNAP_DIR/delta-$sid.txt"; fi
# This reviewer reads every diff it was given: the read record the real reviewer would leave.
rm -f "$FX_SNAP_DIR/targets-$sid.json"
if [[ -n "$targets" ]]; then cp "$targets" "$FX_SNAP_DIR/targets-$sid.json"; fi
if [[ -n "$rlog" ]]; then node "$FX_READ_LOG_JS" "$rlog" "$targets"; fi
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
# trin <sid> — the assemble into $P/<sid>-tr.md (A_RC); trloop <sid> — the loop over that input.
trin() {
    A_RC=0
    ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/assemble-test-review-input.js" --session "$1" --worktree "$REPO" --output "$P/$1-tr.md" ) >/dev/null 2>"$FX_TMP/trin.err" || A_RC=$?
}
trloop() {
    local sid="$1" errf="$FX_TMP/trloop.err"
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format test-review --session-id "$sid" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/$sid-tr.md" --repo-root "$REPO" --cap 3 2>"$errf"
    )" || L_RC=$?
    L_ERR="$(cat "$errf" 2>/dev/null)"
}
tr_ref() { git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$1/test-review${2:+:$2}" 2>/dev/null; }
sent_entry() { node -e 'try { const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(String(s.entries[process.argv[2]])); } catch (_) {}' "$(np "$(ctl "$1")/test-review-review-sent.json")" "$2"; }

case_begin "test-review-unchanged-rerun-uses-no-round" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed tr1
printf 'echo TR-ONE\n' > "$REPO/tests/u.sh"
git -C "${REPO:?}" add tests/u.sh
trin tr1
assert_eq "precondition: the assemble writes the input" "0" "$A_RC"
assert_eq "the sent record holds the index blob" "$(git -C "${REPO:?}" rev-parse :tests/u.sh)" "$(sent_entry tr1 tests/u.sh)"
trloop tr1
assert_eq "precondition: round 1 is NON_APPROVED" "1" "$L_RC"
assert_eq "round 1 records the index blob under refs/agents-review/<sid>/test-review" "$(git -C "${REPO:?}" rev-parse :tests/u.sh)" "$(tr_ref tr1 tests/u.sh)"
trloop tr1
assert_contains "an unedited re-run prints UNCHANGED" "## Codex Review: UNCHANGED" "$L_OUT"
assert_eq "the unedited re-run ends with the last row's exit" "1" "$L_RC"
assert_eq "the unedited re-run starts no reviewer" "1" "$(calls tr1)"
assert_eq "the unedited re-run adds no round" "1" "$(rows tr1 test-review)"
ONE_BLOB="$(git -C "${REPO:?}" rev-parse :tests/u.sh)"
printf 'echo TR-TWO\n' >> "$REPO/tests/u.sh"
git -C "${REPO:?}" add tests/u.sh
trin tr1
trloop tr1
assert_eq "a staged edit runs the reviewer" "2" "$(calls tr1)"
assert_eq "the edited round is a delta row" "delta" "$(row tr1 test-review -1 scope)"
SENT="$(cat "$FX_TMP/input.txt" 2>/dev/null)"
assert_eq "the reviewer gets the edited test as a diff from the reviewed version" "tests/u.sh $ONE_BLOB $(git -C "${REPO:?}" rev-parse :tests/u.sh)" "$(targets_of "$FX_TMP/targets-tr1.json")"
assert_contains "the input names the edited test" "tests/u.sh" "$SENT"
assert_not_contains "the input carries no line of the diff" "echo TR-TWO" "$SENT"
assert_not_contains "the body of an unchanged test is not sent" "$(cat "$REPO/tests/t.sh")" "$SENT"
git -C "${REPO:?}" rm -q tests/t.sh
trin tr1
assert_eq "a deleted test is '-' in the sent record" "-" "$(sent_entry tr1 tests/t.sh)"
trloop tr1
assert_eq "the round after the deletion is recorded" "3" "$(rows tr1 test-review)"
assert_eq "the record no longer holds the deleted test" "" "$(tr_ref tr1 tests/t.sh)"
case_end

# Step 19 (#2929): what a Dropped record does to the next run of the loop.
# ploop <sid> — the detail-plan loop over $P/draft.md; ploop_over <sid> — the same with an over-limit reviewer.
ploop() {
    local errf="$FX_TMP/ploop.err"
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format detail-plan --session-id "$1" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/draft.md" --repo-root "$REPO" --cap 2 2>"$errf"
    )" || L_RC=$?
    L_ERR="$(cat "$errf" 2>/dev/null)"
}
ploop_over() { export FX_HEADER=FAILED-OVER-LIMIT; ploop "$1"; unset FX_HEADER; }
draft() { printf 'keep\n%s\n' "$1" > "$P/draft.md"; }
# over_trin <sid> — the assemble past the character limit: exit 21, the whole input is Dropped.
over_trin() { A_RC=0; over_limit_assemble "$1" "$P/$1-tr.md" || A_RC=$?; }
stage_u() { printf 'echo %s\n' "$1" > "$REPO/tests/u.sh"; git -C "${REPO:?}" add tests/u.sh; }
bl() { ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/review-baseline" "$1" --session "$2" --format "$3" --repo "$REPO" "${@:4}" ) 2>&1; }
dropped_state() { bl dropped-show "$1" "$2" | tr '\n' ' ' | sed 's/ $//'; }
over_flag() { node -e 'try { process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).over_limit)); } catch (_) { process.stdout.write("no-record"); }' "$(np "$(ctl "$1")/$2-review-dropped.json")"; }

case_begin "plan-dropped-is-resent-until-the-cap" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed dp1
draft v1
ploop dp1
assert_eq "precondition: round 1 is NON_APPROVED" "1" "$L_RC"
assert_eq "the row carries the loop's --cap value" "2" "$(row dp1 detail-plan -1 cap)"
draft v2
ploop_over dp1
assert_eq "precondition: an over-limit draft is exit 12" "12" "$L_RC"
assert_eq "the refused draft is Dropped" "state=pending path=draft.md" "$(dropped_state dp1 detail-plan)"
assert_eq "the refusal of the whole input is flagged over_limit" "true" "$(over_flag dp1 detail-plan)"
BEFORE="$(calls dp1)"
ploop dp1
assert_eq "the unedited re-run starts the reviewer" "$((BEFORE + 1))" "$(calls dp1)"
assert_contains "the unedited re-run sends the Dropped change" "v2" "$(cat "$FX_TMP/delta-dp1.txt" 2>/dev/null)"
assert_eq "the re-run before approval is a delta round" "delta" "$(row dp1 detail-plan -1 scope)"
assert_eq "the sent draft leaves the Dropped record" "state=none" "$(dropped_state dp1 detail-plan)"

LAST="$L_RC"
bl dropped-write dp1 detail-plan --paths draft.md --round 3 --scope delta >/dev/null
bl scope dp1 detail-plan --draft "$P/draft.md" >/dev/null
assert_eq "review-baseline scope reads the Dropped record without removing it" "state=pending path=draft.md" "$(dropped_state dp1 detail-plan)"
BEFORE="$(calls dp1)"
ploop dp1
assert_contains "a draft back at the reviewed version is UNCHANGED" "## Codex Review: UNCHANGED" "$L_OUT"
assert_eq "it returns the previous verdict" "$LAST" "$L_RC"
assert_eq "it starts no reviewer" "$BEFORE" "$(calls dp1)"
assert_eq "it removes the Dropped record" "state=none" "$(dropped_state dp1 detail-plan)"

assert_eq "precondition: two rounds spend the cap" "2" "$(rows dp1 detail-plan)"
draft v3
bl dropped-write dp1 detail-plan --paths draft.md --round 3 --scope delta >/dev/null
BEFORE="$(calls dp1)"
ploop dp1
assert_eq "a Dropped draft at the cap is exit 2" "2" "$L_RC"
assert_eq "no reviewer is started at the cap" "$BEFORE" "$(calls dp1)"
assert_eq "the Dropped record waits for the accept exit" "state=pending path=draft.md" "$(dropped_state dp1 detail-plan)"
case_end

case_begin "test-review-dropped-after-approval-uses-the-one-extra-delta" "bin/lib/codex-review-loop/baseline-pass.sh"
st seed tr2
reply tr2 test-review any APPROVED
stage_u TR2-ONE
trin tr2
trloop tr2
assert_eq "precondition: round 1 approves" "0" "$L_RC"
stage_u TR2-TWO
over_trin tr2
assert_eq "precondition: an input over the character limit is exit 21" "21" "$A_RC"
assert_eq "exit 21 is flagged over_limit" "true" "$(over_flag tr2 test-review)"
stage_u TR2-ONE
bl scope tr2 test-review >/dev/null
assert_contains "review-baseline scope keeps the test-review record" "state=pending" "$(dropped_state tr2 test-review)"
trin tr2
trloop tr2
assert_contains "tests back at the reviewed version are UNCHANGED" "## Codex Review: UNCHANGED" "$L_OUT"
assert_eq "the previous approval is returned" "0" "$L_RC"
assert_eq "no reviewer is started for the reviewed version" "1" "$(calls tr2)"
assert_eq "the test-review Dropped record is removed" "state=none" "$(dropped_state tr2 test-review)"

stage_u TR2-TWO
over_trin tr2
trin tr2
# A recorded version plus a pending Dropped record makes this a delta, manifest or not.
assert_eq "the unedited assemble lists the Dropped test as one to read" "must_read=tests/u.sh" "$(bl must-read-show tr2 test-review)"
assert_eq "it sends the Dropped version" "$(git -C "${REPO:?}" rev-parse :tests/u.sh)" "$(sent_entry tr2 tests/u.sh)"
trloop tr2
assert_eq "the re-run starts the reviewer" "2" "$(calls tr2)"
assert_eq "the re-run after approval is the extra delta" "extra-delta" "$(row tr2 test-review -1 scope)"
assert_eq "the sent test leaves the Dropped record" "state=none" "$(dropped_state tr2 test-review)"
case_end

finish
