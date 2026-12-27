#!/usr/bin/env bash
# tests/bin/feature-1682-wip-check-many.sh
# Tests: bin/github-issues/wip-state.sh, bin/github-issues/wip-state/cmd-check.sh, bin/github-issues/wip-state/cmd-check-many.sh, bin/github-issues/wip-state/gh-limited.sh
# Tags: feature-1682, github-issues, wip-state, companion-issues, TL2, scope:issue-specific, pwsh-not-required
# Batch WIP check: check-many gives the verdicts of the single check within a bounded number of gh calls.
# TL3 gap (what this test does NOT catch): the real GraphQL cost limit and response time of a
#   20-issue query, and a field the real schema lacks.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
#   bin/check-verification-gate.sh category: cli-external.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TMP_ROOT="$(make_tmp)"; readonly TMP_ROOT
trap 'cd / && rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/iso"
mkdir -p "$TMP_ROOT/empty-transcripts" "$TMP_ROOT/bin" "$TMP_ROOT/fx" "$TMP_ROOT/runs" "$TMP_ROOT/glab"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/empty-transcripts" CLAUDE_CODE_SESSION_ID="own-sid"
unset WIP_STATE_STATUS_FIELD_ID WIP_STATE_SESSION_ID_FIELD_ID COMPANION_PID_DIR COMPANION_NAME_PREFIX
unset _ISSUE_CREATE_INTERNAL_OWNER _ISSUE_CREATE_INTERNAL_PROJECT_NUM _ISSUE_CREATE_INTERNAL_PROJECT_ID

PARTS="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1682-wip-check-many"
WIP="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/wip-state.sh"
node "$(np "$PARTS/make-fixtures.js")" "$(np "$TMP_ROOT/fx")" || exit 1
cat > "$TMP_ROOT/bin/gh" <<'GH'
#!/usr/bin/env bash
exec node "$GHM_SCRIPT" "$@"
GH
GHM_SCRIPT="$(np "$PARTS/gh-mock.js")"
# glab: labels of issue N come from <glab>/labels-N; no such file is a read failure.
cat > "$TMP_ROOT/bin/glab" <<'GLAB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GLAB_DIR/calls"
[ -f "$GLAB_DIR/labels-$3" ] || exit 1
cat "$GLAB_DIR/labels-$3"
GLAB
# alive.js <pid>: never-started, alive or gone, for an OS process id.
cat > "$TMP_ROOT/alive.js" <<'ALIVE'
"use strict";
const pid = Number(process.argv[2]);
let state = "never-started";
if (pid > 0) {
  try { process.kill(pid, 0); state = "alive"; } catch { state = "gone"; }
}
console.log(state);
ALIVE
chmod +x "$TMP_ROOT/bin/gh" "$TMP_ROOT/bin/glab"
export PATH="$TMP_ROOT/bin:$PATH" GLAB_DIR="$TMP_ROOT/glab" GHM_SCRIPT

for repo in github gitlab; do
    harness_git_init "$TMP_ROOT/$repo"
    git -C "${TMP_ROOT:?}/$repo" remote add origin "https://$repo.com/example-org/widgets.git"
done

# wip <run> <fixture> <args...> — one wip-state.sh run in the RUN_REPO repo. Sets R_RC and R (its
# dir: out, err, log, rc). RUN_ENV holds extra VAR=value words for env.
RUN_ENV=()
RUN_REPO=github
wip() {
    R="$TMP_ROOT/runs/$1"
    mkdir -p "$R"
    : > "$R/log"
    R_RC=0
    ( cd "$TMP_ROOT/$RUN_REPO" && export GHM_FIXTURE GHM_LOG GHM_HANG_PID && GHM_FIXTURE="$(np "$TMP_ROOT/fx/$2.json")" \
        && GHM_LOG="$(np "$R/log")" && GHM_HANG_PID="$(np "$R/hang.pid")" \
        && run_with_timeout 40 env ${RUN_ENV[@]+"${RUN_ENV[@]}"} bash "$WIP" "${@:3}" ) > "$R/out" 2> "$R/err" || R_RC=$?
    printf '%s\n' "$R_RC" > "$R/rc"
}
# take <run> — R_RC and R of a run made in the background.
take() { R="$TMP_ROOT/runs/$1"; R_RC="$(cat "$R/rc")"; }
rows() { tr -d '\r' < "$R/out"; }
calls() { wc -l < "$R/log" | tr -d ' '; }
key_of() { tr -d '\r' < "$R/err" | sed -n "s/^$1=//p" | tail -1; }
# eq <label> <want> <got>
eq() {
    if [ "$2" = "$3" ]; then
        pass "$1"
    else
        fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3") err=$(tail -2 "$R/err" | tr '\n' ' ')"
    fi
}

# The verdict each fixture issue gets; 607 is in no fixture (NOT_FOUND).
cat > "$TMP_ROOT/verdicts" <<'VERDICTS'
601 same
602 other
603 none
604 none
605 other
606 none
607 unknown
608 unknown
609 none
610 same
611 same
612 same
613 other
VERDICTS
NUMBERS="$(awk '{print $1}' "$TMP_ROOT/verdicts")"

case_begin "single-check-verdicts-are-unchanged" "bin/github-issues/wip-state/cmd-check.sh"
# The first run fills the project cache; the others run side by side on the warm cache.
wip check-cold verdicts check 601
eq "check 601 on an empty cache prints same" "0 same" "$R_RC $(rows)"
eq "check on an empty cache keeps its number of gh calls" "14" "$(calls)"
CACHE="$WORKFLOW_STATE_DIR/cache/project-resolve.tsv"
cp "$CACHE" "$TMP_ROOT/cache-of-check" 2>/dev/null
for n in $NUMBERS; do
    wip "check-$n" verdicts check "$n" &
done
wait
while read -r n want; do
    R="$TMP_ROOT/runs/check-$n"
    exp="0 $want"
    [ "$want" = unknown ] && exp="1 "
    eq "check $n" "$exp" "$(cat "$R/rc") $(rows)"
done < "$TMP_ROOT/verdicts"
R="$TMP_ROOT/runs/check-601"
eq "check on a warm cache keeps its number of gh calls" "6" "$(calls)"
case_end

case_begin "check-many-matches-check-on-every-branch" "bin/github-issues/wip-state/cmd-check-many.sh"
# shellcheck disable=SC2086
wip many-all verdicts check-many --need 99 $NUMBERS
eq "check-many exits 0" "0" "$R_RC"
while read -r n want; do
    single="$(tr -d '\r' < "$TMP_ROOT/runs/check-$n/out")"
    [ "$(cat "$TMP_ROOT/runs/check-$n/rc")" = 0 ] || single=unknown
    eq "check-many $n agrees with check ($want)" "$n"$'\t'"$single" "$(rows | grep "^$n"$'\t')"
done < "$TMP_ROOT/verdicts"
eq "the rows are in the order given, one each" "$(tr ' ' '\t' < "$TMP_ROOT/verdicts")" "$(rows)"
eq "13 issues take 2 preparation calls and 1 batch" "3" "$(calls)"
eq "GH_CALLS is the mock's own count" "3" "$(key_of GH_CALLS)"
eq "a full run exits without a stop reason" "0 " "$R_RC $(key_of STOP_REASON)"
case_end

case_begin "verdicts-follow-the-board-fields" "bin/github-issues/wip-state/cmd-check-many.sh"
# Each run has a state dir, and so a project cache, of its own: they go side by side.
alone() { RUN_ENV+=("WORKFLOW_STATE_DIR=$TMP_ROOT/state-$1" "WORKFLOW_PLANS_DIR=$TMP_ROOT/plans-$1"); wip "$@"; }
alone nosid-one no-sid-field check 601 &
alone nosid no-sid-field check-many --need 9 601 604 &
alone nostatus no-status-field check-many --need 9 601 &
# The field ids given in the environment win over the field names.
RUN_ENV=(WIP_STATE_STATUS_FIELD_ID=FS_stage WIP_STATE_SESSION_ID_FIELD_ID=FT_sid)
alone stage-one stage check 602 &
alone stage stage check-many --need 9 601 602 &
# Without the field ids, check stops on them (exit 2) before it looks at the board.
RUN_ENV=(WIP_STATE_STATUS_FIELD_ID=FS_status WIP_STATE_SESSION_ID_FIELD_ID=FT_sid)
alone nolink-one no-link check 601 &
alone nolink no-link check-many --need 9 601 &
RUN_ENV=()
wait
take nosid-one
eq "check without a session-id field: In Progress is other" "0 other" "$R_RC $(rows)"
take nosid
eq "check-many without a session-id field agrees" $'601\tother\n604\tnone' "$(rows)"
take stage-one
eq "check reads the status of the given field id" "0 same" "$R_RC $(rows)"
take stage
eq "check-many reads the status of the given field id" $'601\tnone\n602\tsame' "$(rows)"
take nostatus
eq "no Status field (check exits 2) is unknown" $'601\tunknown' "$(rows)"
take nolink-one
eq "check without a linked board is none" "0 none" "$R_RC $(rows)"
take nolink
eq "check-many without a linked board is none" $'601\tnone' "$(rows)"
case_end

case_begin "need-stops-the-check" "bin/github-issues/wip-state/cmd-check-many.sh"
# shellcheck disable=SC2046
wip need-31 many check-many --need 1 $(seq 1001 1060)
eq "the only free issue is the 31st: 2 batches, not 3" "0 4" "$R_RC $(calls)"
eq "30 held issues are passed over" "30" "$(rows | head -30 | grep -c $'\tother$')"
eq "the 31st is reached" $'1031\tnone' "$(rows | sed -n 31p)"
eq "nothing of the batch never asked for is printed" "0 0" "$R_RC $(rows | awk '$1 > 1040' | wc -l | tr -d ' ')"
eq "reaching --need is no early stop" "0 " "$R_RC $(key_of STOP_REASON)"
# An unknown row stays a candidate, so it counts toward --need.
# shellcheck disable=SC2046
wip need-unknown many check-many --need 1 9999 $(seq 1001 1020) 1040
eq "an unknown row counts toward --need" "0 3 9999"$'\t'"unknown" "$R_RC $(calls) $(rows | head -1)"
case_end

case_begin "two-hundred-within-twelve-calls" "bin/github-issues/wip-state/cmd-check-many.sh"
take check-cold
eq "a single check leaves a project cache" "0 yes" "$R_RC $(grep -q PVT_main "$TMP_ROOT/cache-of-check" && echo yes || echo no)"
# A cached board that is wrong: reading it would make every verdict none.
mkdir -p "$(dirname "$CACHE")"
sed 's/PVT_main/PVT_stale/' "$TMP_ROOT/cache-of-check" > "$CACHE"
BEFORE="$(cksum < "$CACHE")"
# shellcheck disable=SC2046
wip two-hundred many check-many --need 5 --gh-max 12 $(seq 1001 1200)
eq "all 200 are judged" "0 200" "$R_RC $(rows | wc -l | tr -d ' ')"
eq "in 12 calls: 2 to prepare, 10 batches" "12 12" "$(calls) $(key_of GH_CALLS)"
eq "the last one is judged from its own card" $'1200\tsame' "$(rows | tail -1)"
eq "the cap was not hit" "0 " "$R_RC $(key_of STOP_REASON)"
eq "gh auth status is not called" "0 0" "$R_RC $(grep -c '^auth' "$R/log")"
eq "the project cache is not written" "0 $BEFORE" "$R_RC $(cksum < "$CACHE")"
rm -rf "$WORKFLOW_STATE_DIR/cache"
wip empty-cache many check-many --need 1 1200
eq "an empty cache also takes 2 preparation calls" $'0 3 1200\tsame' "$R_RC $(calls) $(rows)"
eq "and none is created" "0 no" "$R_RC $([ -e "$CACHE" ] && echo yes || echo no)"
RUN_ENV=(_ISSUE_CREATE_INTERNAL_OWNER=example-org _ISSUE_CREATE_INTERNAL_PROJECT_NUM=7 _ISSUE_CREATE_INTERNAL_PROJECT_ID=PVT_main)
RUN_ENV+=(WIP_STATE_STATUS_FIELD_ID=FS_status WIP_STATE_SESSION_ID_FIELD_ID=FT_sid)
wip given-board many check-many --need 1 1200
eq "a board given by the caller needs no preparation call" $'0 1 1200\tsame' "$R_RC $(calls) $(rows)"
RUN_ENV=()
case_end

case_begin "early-stops-keep-what-was-read" "bin/github-issues/wip-state/gh-limited.sh"
# shellcheck disable=SC2046
wip cap many check-many --need 99 --gh-max 4 $(seq 1001 1060)
eq "--gh-max 4: 2 batches are printed" "0 40" "$R_RC $(rows | wc -l | tr -d ' ')"
eq "--gh-max 4: the reason is call-cap" "call-cap" "$(key_of STOP_REASON)"
eq "--gh-max 4: 4 calls, counted right" "4 4" "$(calls) $(key_of GH_CALLS)"
wip cap-prep many check-many --need 1 --gh-max 1 1200
eq "a cap below the preparation judges nothing" "1  1" "$R_RC $(rows) $(calls)"
RUN_ENV=(GHM_FAIL_AT=4)
# shellcheck disable=SC2046
wip failed many check-many --need 99 $(seq 1001 1040)
eq "a failed 2nd batch keeps the 1st and judges none of its own" "0 20 0" "$R_RC $(rows | head -20 | grep -c $'\tother$') $(rows | awk '$1 > 1020 && $2 != "unknown"' | wc -l | tr -d ' ')"
eq "a failed 2nd batch: gh-failed" "gh-failed 4" "$(key_of STOP_REASON) $(key_of GH_CALLS)"
RUN_ENV=(GHM_HANG_AT=4)
T0=$SECONDS
# shellcheck disable=SC2046
wip hang many check-many --need 99 --gh-timeout 2 $(seq 1001 1040)
SPENT=$((SECONDS - T0))
eq "a silent 2nd batch keeps the 1st" "0 20" "$R_RC $(rows | grep -c $'\tother$')"
eq "a silent 2nd batch: gh-call-timeout" "gh-call-timeout" "$(key_of STOP_REASON)"
HANG_PID="$(cat "$R/hang.pid" 2>/dev/null || echo 0)"
eq "the silent call was started and is gone" "gone" "$(node "$(np "$TMP_ROOT/alive.js")" "$HANG_PID")"
eq "it was stopped by the limit, not waited for" "0 yes" "$R_RC $([ "$SPENT" -lt 25 ] && echo yes || echo "no: ${SPENT}s")"
RUN_ENV=()
case_end

case_begin "preparation-failure-judges-nothing" "bin/github-issues/wip-state/cmd-check-many.sh"
for at in 1 2; do
    RUN_ENV=("GHM_FAIL_AT=$at")
    wip "prep-fail-$at" many check-many --need 1 1200
    eq "preparation call $at fails: exit 1, no row" "1  $at" "$R_RC $(rows) $(calls)"
    eq "preparation call $at fails: GH_CALLS is still reported" "$at" "$(key_of GH_CALLS)"
done
RUN_ENV=(-u CLAUDE_CODE_SESSION_ID)
wip no-own-sid many check-many --need 1 1200
eq "no own session id: exit 1, no row" "1 " "$R_RC $(rows)"
wip given-sid many check-many --session-id own-sid --need 1 1200
eq "--session-id is used as the own id" $'0 1200\tsame' "$R_RC $(rows)"
RUN_ENV=()
case_end

case_begin "usage-errors-start-no-gh" "bin/github-issues/wip-state.sh"
wip usage-control many check-many --need 1 --gh-max 12 --gh-timeout 9 1200
CONTROL=$R_RC
eq "control: the well-formed call exits 0" "0" "$CONTROL"
cat > "$TMP_ROOT/usage" <<'USAGE'
no --need|1200
--need 0|--need 0 1200
--need not a number|--need x 1200
--need without a value|1200 --need
no issue number|--need 1
issue number 0|--need 1 1200 0
issue number not a number|--need 1 1200 12a
--gh-max 0|--need 1 --gh-max 0 1200
--gh-max not a number|--need 1 --gh-max x 1200
--gh-timeout 0|--need 1 --gh-timeout 0 1200
--gh-timeout not a number|--need 1 --gh-timeout 1.5 1200
unknown option|--need 1 --bogus 1200
USAGE
while IFS='|' read -r label args; do
    # shellcheck disable=SC2086
    wip "usage-${label// /_}" many check-many $args </dev/null &
done < "$TMP_ROOT/usage"
wait
while IFS='|' read -r label args; do
    take "usage-${label// /_}"
    eq "$label: exit 2, no row, no gh (control exits 0)" "2  0 0" "$R_RC $(rows) $(calls) $CONTROL"
done < "$TMP_ROOT/usage"
wip check-two many check 1200 1199
eq "check still takes one number only" "2 " "$R_RC $(rows)"
case_end

case_begin "gitlab-checks-one-by-one" "bin/github-issues/wip-state/cmd-check-many.sh"
printf '{"labels":[{"name":"status:wip"},{"name":"wip-fp:own-sid"}]}\n' > "$GLAB_DIR/labels-701"
printf '{"labels":[{"name":"status:wip"},{"name":"wip-fp:other-sid"}]}\n' > "$GLAB_DIR/labels-702"
printf '{"labels":[{"name":"bug"}]}\n' > "$GLAB_DIR/labels-703"
RUN_REPO=gitlab
wip gl-one many check 702
eq "check on GitLab" "0 other" "$R_RC $(rows)"
wip gl-many many check-many --need 9 702 701 703 704
eq "check-many on GitLab gives the same verdicts, without gh" $'0 0 702\tother\n701\tsame\n703\tnone\n704\tunknown' "$R_RC $(calls) $(rows)"
: > "$GLAB_DIR/calls"
wip gl-need many check-many --need 1 702 701 703
eq "--need stops on GitLab too" $'0 702\tother\n701\tsame' "$R_RC $(rows)"
eq "one glab call per checked issue" "2" "$(wc -l < "$GLAB_DIR/calls" | tr -d ' ')"
RUN_REPO=github
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
