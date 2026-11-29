#!/usr/bin/env bash
# tests/bin/bin-run-tests-baseline-live-switch.sh
# Tests: bin/lib/run-tests-baseline-live.sh, bin/lib/run-tests-baseline-timeout.sh
# Tags: run-tests, baseline, live, switch, budget, scope:issue-specific, pwsh-not-required, TL2
#
# #3071 C1 — the canary switch RUN_TESTS_BASELINE_DECIDE_LIVE (unset / on / off / old=<n>[,<n>]), the
# layer-1 cascade, invalid -> off, the 20 s reserve only an active layer takes, and the per-stage
# fallback of a failed live batch. Budget tests elsewhere pin the switch to off; the on boundary is here.
# Provisional contract: RTB_LIVE_LAYERS_DEFAULT is honoured from the environment or read at call time.
# TL3 gap: the switch's effect on a real CLI run (which layer's verdict lands, the one `merge-base resolved
# rest=<N>` line under default and off) is owned by the corpus (cps_compare_layer / cps_assert_mb_resolved).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT/iso"
export WORKFLOW_STATE_DIR="$(np "$TMPROOT/iso/workflow-state")" WORKFLOW_PLANS_DIR="$(np "$TMPROOT/iso/plans")"
unset CLAUDE_CODE_SESSION_ID RTB_BUDGET_TOTAL RUN_TESTS_BASELINE_DECIDE_LIVE RTB_LIVE_LAYERS_DEFAULT
export RUN_ALL_CACHE_DIR="$TMPROOT/cache"
mkdir -p "$RUN_ALL_CACHE_DIR"

LIB_DIR="$SCRIPT_CHECKOUT_ROOT/bin/lib"
LIVE_LIB="$LIB_DIR/run-tests-baseline-live.sh"
TIMEOUT_LIB="$LIB_DIR/run-tests-baseline-timeout.sh"
CLI="$SCRIPT_CHECKOUT_ROOT/bin/run-tests-baseline"
ERRF="$TMPROOT/stderr"

# ls_eval <switch|UNSET> <default-layers> <script> — a child bash with the switch set (or unset), the
# default layers pinned, the timeout and live libs sourced, then <script>. Sets LS_OUT, LS_ERR, LS_RC
# (98 = a lib could not be sourced).
ls_eval() {
  local sw="$1" dflt="$2" script="$3"
  local -a envv=(env -u RUN_TESTS_BASELINE_DECIDE_LIVE RTB_BUDGET_TOTAL=600 RTB_LIVE_LAYERS_DEFAULT="$dflt")
  [ "$sw" = UNSET ] || envv+=(RUN_TESTS_BASELINE_DECIDE_LIVE="$sw")
  LS_RC=0
  LS_OUT="$(run_with_timeout 30 "${envv[@]}" bash -c '. "$1" || exit 98; . "$2" || exit 98; RTB_LIVE_LAYERS_DEFAULT="$3"; eval "$4"' ls "$TIMEOUT_LIB" "$LIVE_LIB" "$dflt" "$script" 2>"$ERRF")" || LS_RC=$?
  LS_ERR="$(cat "$ERRF")"
}

LAYERS='for n in 1 2 3 4; do rtb_live_layer_on "$n" && printf 1 || printf 0; done'
ACTIVE='rtb_live_active && printf active || printf inactive'
budget() { printf 'rtb_timeout_budget_into "%s" %s; printf %%s "$RTB_TIMEOUT_APPLIED_OUT"' "$1" "$2"; }

# ls_expect <label> <switch> <default> <script> <want> <stderr: none|some>
ls_expect() {
  ls_eval "$2" "$3" "$4"
  if [ "$LS_RC" -ne 0 ] || [ "$LS_OUT" != "$5" ]; then
    fail "$1" "want [$5] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"
  elif [ "$6" = none ] && [ -n "$LS_ERR" ]; then
    fail "$1" "unexpected stderr: $LS_ERR"
  elif [ "$6" = some ] && [ -z "$LS_ERR" ]; then
    fail "$1" "expected a stderr line, got none"
  else
    pass "$1: $5"
  fi
}

case_begin "LS-switch-values" "bin/lib/run-tests-baseline-live.sh"
ls_expect "LS unset -> default layers on" UNSET "1,2,3,4" "$LAYERS" 1111 none
ls_expect "LS on -> default layers on" on "1,2,3,4" "$LAYERS" 1111 none
ls_expect "LS on with a partial default -> only those layers" on "1,2" "$LAYERS" 1100 none
ls_expect "LS off -> every layer old" off "1,2,3,4" "$LAYERS" 0000 none
ls_expect "LS old=2,3 -> only layers 2 and 3 old" "old=2,3" "1,2,3,4" "$LAYERS" 1001 none
ls_expect "LS old=4 -> only layer 4 old" "old=4" "1,2,3,4" "$LAYERS" 1110 none
ls_expect "LS empty default (C1) -> no layer on" UNSET "" "$LAYERS" 0000 none
case_end

case_begin "LS-layer1-cascade" "bin/lib/run-tests-baseline-live.sh"
# Layers 2-4 read the parser's output, so layer 1 old forces them old and says so on stderr.
ls_expect "LS old=1 -> layers 2-4 old too" "old=1" "1,2,3,4" "$LAYERS" 0000 some
ls_expect "LS old=1,3 -> every layer old" "old=1,3" "1,2,3,4" "$LAYERS" 0000 some
ls_eval "old=1" "1,2,3,4" "$LAYERS"
n="$(printf '%s\n' "$LS_ERR" | grep -c .)"
if [ "$LS_RC" -eq 0 ] && [ "$n" -eq 1 ]; then pass "LS old=1 prints exactly one stderr line"; else fail "LS old=1 stderr" "want rc 0 and 1 line, got rc=$LS_RC and $n: $LS_ERR"; fi
case_end

case_begin "LS-invalid-is-off" "bin/lib/run-tests-baseline-live.sh"
for bad in bogus "old=" "old=5" "old=x" "ON" "old=1;2"; do
  ls_expect "LS invalid [$bad] -> off with a warning" "$bad" "1,2,3,4" "$LAYERS" 0000 some
done
case_end

case_begin "LS-active" "bin/lib/run-tests-baseline-live.sh"
ls_expect "LS active: unset, default 1-4" UNSET "1,2,3,4" "$ACTIVE" active none
ls_expect "LS active: old=2,3 keeps 1 and 4" "old=2,3" "1,2,3,4" "$ACTIVE" active none
ls_expect "LS inactive: off" off "1,2,3,4" "$ACTIVE" inactive none
ls_expect "LS inactive: old=1 cascades" "old=1" "1,2,3,4" "$ACTIVE" inactive some
ls_expect "LS inactive: empty default (C1)" UNSET "" "$ACTIVE" inactive none
ls_expect "LS inactive: invalid value" bogus "1,2,3,4" "$ACTIVE" inactive some
case_end

case_begin "LS-constants" "bin/lib/run-tests-baseline-timeout.sh"
ls_expect "LS RTB_LIVE_RESERVE is 20 s (two batches)" off "" 'printf %s "${RTB_LIVE_RESERVE:-unset}"' 20 none
ls_expect "LS RTB_LIVE_BATCH_CAP is 10 s" off "" 'printf %s "${RTB_LIVE_BATCH_CAP:-unset}"' 10 none
case_end

case_begin "LS-budget-reserve" "bin/lib/run-tests-baseline-timeout.sh"
# total 600 - safety 45 - grace 2 - elapsed; minus the 20 s reserve only while a live layer is on.
ls_expect "LS budget active, elapsed 0 -> 533" UNSET "1,2,3,4" "$(budget "" 0)" 533 none
ls_expect "LS budget off, elapsed 0 -> 553" off "1,2,3,4" "$(budget "" 0)" 553 none
ls_expect "LS budget C1 default (no layer), elapsed 0 -> 553" UNSET "" "$(budget "" 0)" 553 none
ls_expect "LS budget old=1 (cascade, inactive) -> 553" "old=1" "1,2,3,4" "$(budget "" 0)" 553 some
ls_expect "LS budget old=2,3 (active) -> 533" "old=2,3" "1,2,3,4" "$(budget "" 0)" 533 none
ls_expect "LS budget off, elapsed 523 -> 30 (min slice)" off "1,2,3,4" "$(budget "" 523)" 30 none
ls_expect "LS budget active, elapsed 523 -> 0 (below min slice)" on "1,2,3,4" "$(budget "" 523)" 0 none
ls_expect "LS budget active, elapsed 503 -> 30" on "1,2,3,4" "$(budget "" 503)" 30 none
ls_expect "LS budget active, requested 100 -> 100" on "1,2,3,4" "$(budget 100 0)" 100 none
ls_expect "LS budget active, requested 540 -> 533" on "1,2,3,4" "$(budget 540 0)" 533 none
ls_expect "LS budget off, requested 540 -> 540" off "1,2,3,4" "$(budget 540 0)" 540 none
case_end

case_begin "LS-settle-limit-reserve" "bin/lib/run-tests-baseline-timeout.sh"
# The settle limit is the stage's whole budget, so it takes the 20 s reserve too: base (reserve 0) and branch
# (RTB_BRANCH_BASE_RESERVE) per switch, then a completed 540 s ledger row settled at each — <reserve>:<limit>/<out>/<why>.
SETTLE="$(printf '. %q || exit 98; RTB_TIMEOUT_LEDGER=([3]=540); RTB_TIMEOUT_LEDGER_TERM=([3]=completed)' "$LIB_DIR/run-tests-baseline-branch.sh")"
SETTLE+='; for r in 0 "$RTB_BRANCH_BASE_RESERVE"; do rtb_timeout_settle_into 3 "$r"; printf "%s:%s/%s/%s|" "$r" "$RTB_TIMEOUT_SETTLE_LIMIT" "$RTB_TIMEOUT_SETTLE_OUT" "$RTB_TIMEOUT_SETTLE_WHY"; done'
ON_WANT="0:533/exceeds-budget/exceeds|150:383/exceeds-budget/exceeds|"
ls_expect "LS settle unset (default on) -> base 533, branch 383" UNSET "1,2,3,4" "$SETTLE" "$ON_WANT" none
ls_expect "LS settle on -> base 533, branch 383" on "1,2,3,4" "$SETTLE" "$ON_WANT" none
ls_expect "LS settle off -> base 553 (540 within), branch 403" off "1,2,3,4" "$SETTLE" "0:553/budget-exhausted/within-limit|150:403/exceeds-budget/exceeds|" none
case_end

# A stub node first on PATH; STUB_KIND picks its behaviour, STUB_MARK records that it was launched.
# Provisional contract: rtb_live_batch <stage> <rel>... runs one node over the rels within RTB_LIVE_BATCH_CAP
# (read at call time), wants one output line per rel, and on failure applies the fallback to rtb_live_layer_on
# before it returns; rtb_live_base_observation <rel> prints the classification's 6th column for <rel>.
STUB="$TMPROOT/stub" MARK="$TMPROOT/stub-launched"
mkdir -p "$STUB"
printf '#!/bin/sh\n: >"%s"\ncase "$STUB_KIND" in\n  cap) sleep 5; exit 0 ;;\n  lines) echo only-one-line; exit 0 ;;\nesac\nexit 1\n' "$MARK" >"$STUB/node"
chmod +x "$STUB/node"
# stub_batch <kind> <stage> — the batch over two rels with the stub, then PATH restored. Prints elapsed seconds.
stub_batch() {
  printf 'rm -f "%s"; s=$SECONDS; export STUB_KIND=%s; PATH="%s:$PATH"; rtb_live_batch %s tests/a.sh tests/b.sh || :; PATH="${PATH#*:}"; e=$((SECONDS - s))' "$MARK" "$1" "$STUB" "$2"
}
# budget_batch <seconds> — the base batch with the exit stub, SECONDS set to <seconds> just after a wall-clock tick
# (sleep to the next second) and right before the call: SECONDS counts whole seconds, so the check reads that value.
budget_batch() {
  printf 'rm -f "%s"; export STUB_KIND=exit; PATH="%s:$PATH"; w=""; [ -z "${EPOCHREALTIME:-}" ] || printf -v w "0.%%06d" $((999999 - 10#${EPOCHREALTIME#*[.,]})); [ -z "$w" ] || sleep "$w"; SECONDS=%s; rtb_live_batch base tests/a.sh tests/b.sh || :; PATH="${PATH#*:}"' "$MARK" "$STUB" "$1"
}
OBS='printf "|"; rtb_live_base_observation tests/a.sh'

case_begin "LS-batch-fallback" "bin/lib/run-tests-baseline-live.sh"
# Failure kind x stage. Branch failure: every layer old. Base failure: the layer-2 front (group i) is applied
# and kept; groups ii / iii / iv (layers 3-4 and the layer-2 back) go old, and base_observation is unknown.
while IFS='|' read -r kind stage cap want obs; do
  [ -n "$kind" ] && [ "${kind#\#}" = "$kind" ] || continue
  script="RTB_LIVE_BATCH_CAP=$cap; $(stub_batch "$kind" "$stage"); $LAYERS"
  [ "$obs" = - ] || script="$script; $OBS"
  ls_eval UNSET "1,2,3,4" "$script; printf '|%s' \"\$e\""
  got="${LS_OUT%|*}" secs="${LS_OUT##*|}"
  msg="run-tests-baseline: live batch failed ($stage): fallback to old path for "
  n="$(printf '%s\n' "$LS_ERR" | grep -c 'live batch failed')" m="$(printf '%s\n' "$LS_ERR" | grep -cF "$msg")"
  wantout="$want"
  [ "$obs" = - ] || wantout="$want|$obs"
  if [ "$LS_RC" -eq 0 ] && [[ "$got" == $wantout ]]; then pass "LS $kind/$stage failure -> $got"
  else fail "LS $kind/$stage failure" "want [$wantout] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
  if [ "$n" -eq 1 ] && [ "$m" -eq 1 ] && [[ "$LS_ERR" =~ fallback\ to\ old\ path\ for\ [^[:space:]] ]]; then pass "LS $kind/$stage prints one fallback line naming the layers"
  else fail "LS $kind/$stage fallback line" "want 1 line [$msg<layers>], got $n: $LS_ERR"; fi
  if [ "$kind" != cap ] || { [[ "$secs" =~ ^[0-9]+$ ]] && [ "$secs" -lt 5 ]; }; then pass "LS $kind/$stage returns without waiting for the stub (${secs}s)"
  else fail "LS $kind/$stage did not stop the batch at the cap" "elapsed [$secs] with cap $cap and a 5 s stub"; fi
done <<'TABLE'
# kind|stage|cap (s)|layers (glob)|base_observation (- = not read)
exit|branch|10|0000|-
exit|base|10|1?00|unknown
cap|branch|1|0000|-
cap|base|1|1?00|unknown
lines|branch|10|0000|-
lines|base|10|1?00|unknown
TABLE
case_end

case_begin "LS-off-base-batch-budget" "bin/lib/run-tests-baseline-live.sh"
# off still runs the base batch (base_observation does not depend on the switch) but keeps no 20 s reserve:
# remaining = total 600 - safety 45 - grace 2 - elapsed. Below RTB_LIVE_BATCH_CAP it skips with unknown.
# Provisional contract: the skip check reads that remaining (no reserve under off). A reserve would make 10 / 11 skip.
# observed / not-observed with budget to spare is pinned by the corpus off run (case-unchanged-layer-off).
while IFS='|' read -r rem want; do
  [ -n "$rem" ] && [ "${rem#\#}" = "$rem" ] || continue
  ls_eval off "1,2,3,4" "$(budget_batch $((553 - rem))); [ -e \"$MARK\" ] && printf launched || printf skipped; $OBS"
  if [ "$LS_RC" -eq 0 ] && [[ "$LS_OUT" == $want ]]; then pass "LS off, remaining ${rem}s -> $LS_OUT"
  else fail "LS off, remaining ${rem}s" "want [$want] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
  if [ "${want%%|*}" = launched ] || ! printf '%s\n' "$LS_ERR" | grep -q 'live batch failed'; then pass "LS off, remaining ${rem}s: a skip is not a batch failure"
  else fail "LS off, remaining ${rem}s: a skip printed a batch failure line: $LS_ERR"; fi
done <<'TABLE'
# remaining (s)|launched-or-skipped|base_observation
9|skipped|unknown
10|launched|*
11|launched|*
TABLE
case_end

case_begin "LS-cli-wiring" "bin/run-tests-baseline"
if grep -q 'run-tests-baseline-live\.sh' "$CLI"; then pass "LS the CLI sources the live lib"; else fail "LS the CLI does not source run-tests-baseline-live.sh"; fi
lines="$(grep -c '' "$CLI")"
if [ "$lines" -le 300 ]; then pass "LS the CLI stays at or under 300 lines ($lines)"; else fail "LS the CLI is $lines lines (limit 300)"; fi
if [ -f "$LIVE_LIB" ]; then pass "LS the live lib exists"; else fail "LS the live lib is missing: $LIVE_LIB"; fi
case_end

# #3071 security fix C2(a): a base FAIL with only command guard hits takes layer 3's reading (the test's own FAIL,
# table 1); a failed base batch turns layer 3 off and must put back the old root-decoy-hit-at-base reading
# (class, detail with its rename suffix, new count, head). The base loop's table 1 result is set by hand here;
# the guard-only check and the rename suffix are the real libs. Row 1 (no guard-only reading) is the bystander.
GO_STUB="$TMPROOT/stub-go"
mkdir -p "$GO_STUB"
printf '#!/bin/sh\ncase "$STUB_KIND" in\n  ok) printf "observed\\nobserved\\n"; exit 0 ;;\n  one) echo observed; exit 0 ;;\nesac\nexit 1\n' >"$GO_STUB/node"
chmod +x "$GO_STUB/node"
GO_LOGS="$TMPROOT/go-logs"
mkdir -p "$GO_LOGS"
printf '[run-all] command guard hit: git push\n' >"$GO_LOGS/7.err"
# go_script <stub-kind> <rename-source|-> — the base loop for tests/a.sh (guard-only FAIL) and tests/b.sh, then
# rtb_live_base_apply; prints reading|CLS|DET|NEWC|NEWH|ORACLE_DET|row 1|base_observation of tests/a.sh.
go_script() {
  local old=""
  [ "$2" = - ] || old="$2"
  printf '. %q || exit 98; . %q || exit 98; LOGDIR=%q; TESTS=(tests/a.sh tests/b.sh); RERUN=(0 1); RUN_OLD=(); RUN_OLD[0]=%q\n' \
    "$LIB_DIR/run-tests-baseline-branch.sh" "$LIB_DIR/run-tests-baseline-classify.sh" "$GO_LOGS" "$old"
  printf 'CLS=(); DET=(); NEWC=(); NEWH=(); CLS[1]=broken DET[1]=passes-at-base NEWC[1]=0 NEWH[1]="[]"\n'
  printf 'RTB_EXEC_STATE=FAIL RTB_EXEC_DECOY=1 RTB_EXEC_SEQ=7\n'
  printf 'if rtb_live_base_guard_only 0; then g=guard; CLS[0]=preexisting DET[0]=fails-at-base-exit-1 NEWC[0]=2 NEWH[0]=%q\n' '["l1","l2"]'
  printf 'else g=old; CLS[0]=undetermined DET[0]=root-decoy-hit-at-base NEWC[0]=0 NEWH[0]="[]"; fi\n'
  printf 'rtb_cls_append_via 0 "${RUN_OLD[0]:-}"\n'
  printf 'export STUB_KIND=%s; PATH=%q:"$PATH"; rtb_live_base_apply; PATH="${PATH#*:}"\n' "$1" "$GO_STUB"
  printf 'printf "%%s|%%s|%%s|%%s|%%s|%%s|%%s|%%s" "$g" "${CLS[0]}" "${DET[0]}" "${NEWC[0]}" "${NEWH[0]}" "${ORACLE_DET[0]:-none}" "${CLS[1]}/${DET[1]}" "$(rtb_live_base_observation tests/a.sh)"\n'
}

case_begin "LS-guard-only-base-fallback" "bin/lib/run-tests-baseline-live.sh"
while IFS=';' read -r kind old sw want; do
  [ -n "$kind" ] && [ "${kind#\#}" = "$kind" ] || continue
  ls_eval "$sw" "1,2,3,4" "$(go_script "$kind" "$old")"
  label="LS guard-only base FAIL, batch $kind, rename $old, switch $sw"
  if [ "$LS_RC" -eq 0 ] && [ "$LS_OUT" = "$want" ]; then pass "$label -> $LS_OUT"
  else fail "$label" "want [$want] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
  n="$(printf '%s\n' "$LS_ERR" | grep -c 'live batch failed (base)')"
  wantn=0
  [ "$kind" = ok ] || wantn=1
  if [ "$n" -eq "$wantn" ]; then pass "$label: $wantn base fallback line(s)"
  else fail "$label: fallback lines" "want $wantn, got $n: $LS_ERR"; fi
done <<'TABLE'
# stub kind;rename source;switch;reading|CLS|DET|NEWC|NEWH|ORACLE_DET|row 1|base_observation
exit;-;UNSET;guard|undetermined|root-decoy-hit-at-base|0|[]|none|broken/passes-at-base|unknown
one;-;UNSET;guard|undetermined|root-decoy-hit-at-base|0|[]|none|broken/passes-at-base|unknown
exit;tests/old.sh;UNSET;guard|undetermined|root-decoy-hit-at-base-via-rename:tests/old.sh|0|[]|none|broken/passes-at-base|unknown
ok;-;UNSET;guard|preexisting|fails-at-base-exit-1|2|["l1","l2"]|root-decoy-hit-at-base|broken/passes-at-base|observed
ok;tests/old.sh;UNSET;guard|preexisting|fails-at-base-exit-1-via-rename:tests/old.sh|2|["l1","l2"]|root-decoy-hit-at-base-via-rename:tests/old.sh|broken/passes-at-base|observed
ok;-;old=3;old|undetermined|root-decoy-hit-at-base|0|[]|none|broken/passes-at-base|observed
exit;-;old=3;old|undetermined|root-decoy-hit-at-base|0|[]|none|broken/passes-at-base|unknown
TABLE
case_end

# #3071 branch word override: a fake live node (RTB_LIVE_JS, set after sourcing) prints FAKE_OUT ("|" = line,
# "," = TAB) and exits FAKE_RC, so the real node stays on PATH. Input version and cache put are stubbed.
FAKE_JS="$TMPROOT/fake-live.js" BA_LOGS="$TMPROOT/ba-logs" PUTLOG="$TMPROOT/ba-put"
mkdir -p "$BA_LOGS"
printf '%s\n' 'const o = process.env.FAKE_OUT || "";' \
  'if (o) process.stdout.write(o.split("|").map((l) => l.replace(",", "\t")).join("\n") + "\n");' \
  'process.exitCode = Number(process.env.FAKE_RC || 0);' >"$FAKE_JS"
# ba_setup <fake-out> <fake-rc> — tests a / b / c, each with old word pass-after-other (passes-alone-on-branch).
ba_setup() {
  printf '. %q || exit 98; rtb_branch_input_version() { printf iv; }; rtb_branch_cache_put() { printf "%%s " "$@" >>%q; }\n' \
    "$LIB_DIR/run-tests-baseline-branch.sh" "$PUTLOG"
  printf 'RTB_LIVE_JS=%q; export FAKE_OUT=%q FAKE_RC=%q; LOGDIR=%q; ROOT=%q; SID=s; RTB_EVIDENCE=e; TMP_BASE=%q\n' \
    "$(np "$FAKE_JS")" "$1" "$2" "$BA_LOGS/run" "$TMPROOT" "$TMPROOT"
  printf 'TESTS=(tests/a.sh tests/b.sh tests/c.sh); declare -A BR_EXIT=([tests/a.sh]=1 [tests/b.sh]=1 [tests/c.sh]=1); BR_RES=()\n'
  printf 'RTB_LIVE_BR_WORD=(pass-after-other pass-after-other pass-after-other); RTB_LIVE_BR_EXC=(0 0 0); RTB_LIVE_BR_RESDIR=(r0 r1 r2)\n'
  printf 'CLS=(passes-alone-on-branch passes-alone-on-branch passes-alone-on-branch); DET=(exit-1-then-pass exit-1-then-pass exit-1-then-pass)\n'
}
BA_OLD='printf "%s|" "${RTB_LIVE_BR_OLD_WORD[0]-unset}" "${RTB_LIVE_BR_OLD_CLS[0]-unset}" "${RTB_LIVE_BR_OLD_DET[0]-unset}"'

case_begin "LS-branch-word-old-kept" "bin/lib/run-tests-baseline-live.sh"
# a: a new word (unrunnable, not a lines word) is applied; b: first column "-"; c: the same word as the old path.
rm -f "$PUTLOG"
ls_eval UNSET "1,2,3,4" "$(ba_setup 'r1,inconclusive:unrunnable|-,-|r1,pass-after-other' 0); rtb_live_branch_apply; $BA_OLD; printf '%s|' \"\${CLS[0]-unset}\" \"\${DET[0]-unset}\" \"\${BR_END[0]-unset}\" \"\${BR_NOREC[0]-unset}\" \"\${BR_RES[0]-unset}\" \"\${ORACLE_CLS[0]-unset}\" \"\${RTB_LIVE_BR_OLD_WORD[1]-unset}\" \"\${RTB_LIVE_BR_OLD_WORD[2]-unset}\" \"\${CLS[1]}\" \"\${CLS[2]}\" \"\$RTB_LIVE_FELL_BACK\""
want="pass-after-other|passes-alone-on-branch|exit-1-then-pass|unset|unset|normal|1|$BA_LOGS/run-branch/cache-0.res|unset|unset|unset|passes-alone-on-branch|passes-alone-on-branch|0|"
if [[ "$LS_RC" -eq 0 && "$LS_OUT" == "$want" ]]; then pass "LS branch word: old word/class/detail kept apart from ORACLE_*, test re-classified"
else fail "LS branch word override" "want [$want] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
n="$(printf '%s\n' "$LS_ERR" | grep -cF 'live: tests/a.sh branch word inconclusive:unrunnable (old path: pass-after-other)')"
m="$(printf '%s\n' "$LS_ERR" | grep -c 'branch word')"
if [[ "$n" -eq 1 && "$m" -eq 1 ]]; then pass "LS branch word: one stderr line, for tests/a.sh only"; else fail "LS branch word stderr" "got: $LS_ERR"; fi
if [[ "$(cat "$PUTLOG" 2>/dev/null)" == "iv tests/a.sh inconclusive:unrunnable - " ]]; then pass "LS branch word: re-cached with the new word"
else fail "LS branch word cache put" "got [$(cat "$PUTLOG" 2>/dev/null)]"; fi
# A failed base batch restores ORACLE_* readings (row 1 here) but leaves the branch-word record of row 0 alone.
ls_eval UNSET "1,2,3,4" "$(ba_setup 'r1,inconclusive:unrunnable|-,-' 0); TESTS=(tests/a.sh tests/b.sh); rtb_live_branch_apply; NEWC=(); NEWH=(); RERUN=(1); CLS[1]=preexisting ORACLE_CLS[1]=undetermined ORACLE_DET[1]=root-decoy-hit-at-base ORACLE_NEWC[1]=0 ORACLE_NEWH[1]='[]'; export FAKE_RC=1; rtb_live_base_apply; $BA_OLD; printf '%s|' \"\${CLS[1]}\" \"\${ORACLE_CLS[1]-unset}\" \"\$RTB_LIVE_FELL_BACK\""
want="pass-after-other|passes-alone-on-branch|exit-1-then-pass|undetermined|unset|1|"
if [[ "$LS_RC" -eq 0 && "$LS_OUT" == "$want" ]]; then pass "LS branch word: a failed base batch keeps the old branch word record"
else fail "LS branch word after base fallback" "want [$want] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
case_end

case_begin "LS-branch-word-not-applied" "bin/lib/run-tests-baseline-live.sh"
while IFS=';' read -r label sw out rc pre; do
  [[ -n "$label" && "${label#\#}" == "$label" ]] || continue
  ls_eval "$sw" "1,2,3,4" "$(ba_setup "$out" "$rc"); TESTS=(tests/a.sh); $pre; rtb_live_branch_apply; $BA_OLD; printf '%s' \"\${CLS[0]-unset}\""
  if [[ "$LS_RC" -eq 0 && "$LS_OUT" == "unset|unset|unset|passes-alone-on-branch" ]]; then pass "LS branch word not applied: $label"
  else fail "LS branch word not applied: $label" "got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
done <<'TABLE'
# label;switch;fake out;fake rc;before apply
same word;UNSET;r1,pass-after-other;0;:
word -;UNSET;r1,-;0;:
named exception;UNSET;r1,fails-alone;0;RTB_LIVE_BR_EXC[0]=1
no result dir;UNSET;r1,fails-alone;0;RTB_LIVE_BR_RESDIR[0]=
switch off;off;r1,fails-alone;0;:
layer 2 old;old=2;r1,fails-alone;0;:
branch batch failed;UNSET;r1,fails-alone;1;:
TABLE
case_end

case_begin "LS-fell-back-evidence" "bin/lib/run-tests-baseline-live.sh"
# Every failed or silently skipped batch sets RTB_LIVE_FELL_BACK (out of the evidence); no rel to batch does not.
EV='printf "%s|" "$RTB_LIVE_FELL_BACK"; rtb_live_active && printf active || printf inactive; rtb_live_evidence && printf "|evidence" || printf "|no-evidence"'
while IFS='~' read -r label sw out rc pre call want; do
  [[ -n "$label" && "${label#\#}" == "$label" ]] || continue
  ls_eval "$sw" "1,2,3,4" "$(ba_setup "$out" "$rc"); $pre; rtb_live_batch $call; $EV"
  if [[ "$LS_RC" -eq 0 && "$LS_OUT" == "$want" ]]; then pass "LS fell back: $label -> $LS_OUT"
  else fail "LS fell back: $label" "want [$want] got [$LS_OUT] rc=$LS_RC stderr: $LS_ERR"; fi
done <<'TABLE'
# label~switch~fake out~fake rc~before~batch args~FELL_BACK|active|evidence
branch batch rc 1~UNSET~r1,x|r1,x~1~:~branch tests/a.sh tests/b.sh~1|active|no-evidence
base batch short of lines~UNSET~observed~0~:~base tests/a.sh tests/b.sh~1|active|no-evidence
base batch budget short~UNSET~observed|observed~0~SECONDS=550~base tests/a.sh tests/b.sh~1|active|no-evidence
no temp dir~UNSET~r1,x~0~unset LOGDIR; mktemp() { return 1; }~branch tests/a.sh~1|active|no-evidence
no rel to batch~UNSET~~1~:~base~0|active|evidence
batch ok~UNSET~r1,x|r1,x~0~:~branch tests/a.sh tests/b.sh~0|active|evidence
base batch ok~UNSET~observed|observed~0~:~base tests/a.sh tests/b.sh~0|active|evidence
batch ok, layers 2 and 3 old~old=2,3~r1,x~0~:~branch tests/a.sh~0|active|evidence
switch off~off~observed~0~:~base tests/a.sh~0|inactive|no-evidence
TABLE
case_end

[ "$FAIL" -eq 0 ]
