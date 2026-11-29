#!/usr/bin/env bash
# tests/bin/feature-3071-live-branch-word-divergence.sh
# Tests: bin/lib/run-tests-baseline-live.sh, bin/lib/run-tests-baseline-decide-shadow.sh
# Tags: run-tests, baseline, live, decide-shadow, divergence, branch-word, scope:issue-specific, pwsh-not-required, TL2
#
# #3071 end to end inside one run: a live branch word that replaces the old one (rtb_live_branch_apply, real classify)
# reaches the real decide shadow node as an unrecorded COMPARED row, whichever capture the test has (none = cache
# reuse, branch only = ledger reuse, both sides = a matching compare), so bin/run-tests-baseline-divergence --check
# reports it; a run whose branch batch failed is decide-vs-old (no evidence), one with nothing to batch is evidence.
# The live node is a fake (RTB_LIVE_JS); the branch input version is stubbed empty so nothing is cached.
# TL3 gap: a real CLI run with a real live node, and the 20-run / 30-day evidence window, are owned by the corpus.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }

TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT/iso"
export WORKFLOW_STATE_DIR="$(np "$TMPROOT/iso/workflow-state")" WORKFLOW_PLANS_DIR="$(np "$TMPROOT/iso/plans")"
unset CLAUDE_CODE_SESSION_ID RTB_BUDGET_TOTAL RTB_LIVE_LAYERS_DEFAULT RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST
export RUN_TESTS_BASELINE_DECIDE_LIVE=on RUN_TESTS_BASELINE_DECIDE_SHADOW=on RUN_ALL_CACHE_DIR="$TMPROOT/cache"
mkdir -p "$RUN_ALL_CACHE_DIR"

RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
DIVERGENCE="$SCRIPT_CHECKOUT_ROOT/bin/run-tests-baseline-divergence"
FAKE_JS="$TMPROOT/fake-live.js"
printf '%s\n' 'const o = process.env.FAKE_OUT || "";' \
  'if (o) process.stdout.write(o.split("|").map((l) => l.replace(",", "\t")).join("\n") + "\n");' \
  'process.exitCode = Number(process.env.FAKE_RC || 0);' >"$FAKE_JS"

# Driver: tests/w.sh (old word pass-after-other, the live word inconclusive:unrunnable) and tests/x.sh (the batch
# reads "-": kept). DRV_CAPTURE = none | branch | both; DRV_NOWORD=1 leaves no branch word to batch.
DRIVER="$TMPROOT/driver.sh"
cat >"$DRIVER" <<'DRIVER'
set -uo pipefail
for _lib in ledger timeout worktree exec homeref branch rename compare classify live; do
  . "$1/bin/lib/run-tests-baseline-$_lib.sh" || exit 98
done
rtb_decide_shadow_install
rtb_live_install
rtb_branch_input_version() { :; }
RTB_LIVE_JS="$DRV_FAKE_JS"
TESTS=(tests/w.sh tests/x.sh) RUN_REL=() RUN_OLD=() RERUN=() B2="" HEAD_SHA=h SID=s RTB_EVIDENCE=e
LOGDIR="$DRV_DIR/logs/run" ROOT="$DRV_DIR" TMP_BASE="$DRV_DIR"
declare -A BR_EXIT=([tests/w.sh]=1 [tests/x.sh]=1)
declare -a CLS=() DET=() NEWC=() NEWH=() BR_RES=() BR_END=() BR_NOREC=()
if [[ "${DRV_NOWORD:-0}" == 1 ]]; then
  CLS=(passes-alone-on-branch passes-alone-on-branch) DET=(exit-1-then-pass exit-1-then-pass)
else
  for i in 0 1; do RTB_LIVE_BR_RESDIR[i]="$DRV_DIR/logs/res-$i"; rtb_branch_classify "$i" pass-after-other 1; done
fi
rtb_live_branch_apply
# The base stage's reading of tests/w.sh (re-classified by the live word): broken / passes-at-base.
[[ -n "${CLS[0]+x}" ]] || { CLS[0]=broken DET[0]=passes-at-base; }
case "$DRV_CAPTURE" in
  branch) RUN_REL[0]=tests/w.sh ;;
  both) RUN_REL[0]=tests/w.sh ;;
esac
cap="${LOGDIR}.decide-shadow-capture.tsv"
[[ "$DRV_CAPTURE" == none ]] || printf 'branch\ttests/w.sh\t%s\t1\t1\t1\t0\t0\t0\tFAIL\t0\n' "$DRV_DIR/logs" >"$cap"
[[ "$DRV_CAPTURE" != both ]] || printf 'merge-base\ttests/w.sh\t%s\t2\t0\t0\t0\t0\t0\tPASS\t0\n' "$DRV_DIR/logs" >>"$cap"
rtb_live_base_apply
printf 'FELL_BACK=%s OLD_WORD=%s\n' "$RTB_LIVE_FELL_BACK" "${RTB_LIVE_BR_OLD_WORD[0]:-}"
rtb_decide_shadow_compare_before_handoff
DRIVER

# lw_run <label> [VAR=val...] — the driver, then divergence --check over its log dir. Sets LW_OUT (driver stdout),
# LW_ERR, LW_RC, LW_LOG, LW_DIV (divergence stdout), LW_DIV_RC.
lw_run() {
  local d="$TMPROOT/lw-$1"; shift
  rm -rf "$d"; mkdir -p "$d/cache" "$d/logs"
  LW_RC=0 LW_DIV_RC=0
  LW_OUT="$(cd "$TMPROOT" && env RUN_ALL_CACHE_DIR="$d/cache" DRV_DIR="$d" DRV_FAKE_JS="$(np "$FAKE_JS")" "$@" \
    bash "$RWT" 60 bash "$DRIVER" "$SCRIPT_CHECKOUT_ROOT" 2>"$d/stderr")" || LW_RC=$?
  LW_ERR="$(cat "$d/stderr")"
  LW_LOG="$(find "$d/cache/baseline/decide-shadow" -maxdepth 1 -name 'divergence-*.tsv' 2>/dev/null | head -n 1)"
  LW_DIV="$(cd "$TMPROOT" && bash "$RWT" 30 node "$(np "$DIVERGENCE")" --dir "$(np "$d/cache/baseline/decide-shadow")" --check 2>&1)" || LW_DIV_RC=$?
}
lw_check() { if eval "$2"; then pass "$1"; else fail "$1" "driver: [$LW_OUT] rc=$LW_RC stderr: $LW_ERR; log: $(cat "$LW_LOG" 2>/dev/null); divergence rc=$LW_DIV_RC: $LW_DIV"; fi; }
T=$'\t'

case_begin "live-branch-word-reaches-divergence" "bin/lib/run-tests-baseline-live.sh"
for capture in none branch both; do
  lw_run "word-$capture" DRV_CAPTURE="$capture" FAKE_OUT='r1,inconclusive:unrunnable|-,-' FAKE_RC=0
  lw_check "$capture: the live word replaced the old one, no fallback" '[[ "$LW_RC" -eq 0 && "$LW_OUT" == "FELL_BACK=0 OLD_WORD=pass-after-other" ]]'
  lw_check "$capture: tests/w.sh is an unrecorded COMPARED row with the old reading" \
    'grep -qE "^COMPARED${T}tests/w.sh${T}passes-alone-on-branch${T}exit-1-then-pass branch-word=pass-after-other${T}broken${T}passes-at-base${T}unrecorded${T}" "$LW_LOG"'
  lw_check "$capture: tests/x.sh (word kept, outside decide) stays NO_COMPARISON" 'grep -qxF "NO_COMPARISON${T}tests/x.sh${T}outside-decide" "$LW_LOG"'
  lw_check "$capture: the run is old-vs-decide" 'grep -qE "^RUN${T}.*${T}direction=old-vs-decide$" "$LW_LOG"'
  lw_check "$capture: the shadow stderr counts one unrecorded" '[[ "$LW_ERR" == *"decide shadow: compared=1 unrecorded=1 no_comparison=1 log="* ]]'
  lw_check "$capture: divergence --check fails on it" '[[ "$LW_DIV_RC" -eq 1 ]] && grep -qxF "check: unmet unrecorded=1 (want 0)" <<<"$LW_DIV"'
  lw_check "$capture: divergence names tests/w.sh only" '[[ "$(grep -cE "^unrecorded " <<<"$LW_DIV")" -eq 1 ]] && grep -qE "^unrecorded [^ ]+ tests/w.sh$" <<<"$LW_DIV"'
  lw_check "$capture: the run counts as evidence" 'grep -qE "^evidence old-vs-decide: runs=1 " <<<"$LW_DIV"'
done
case_end

case_begin "live-fallback-direction-divergence" "bin/lib/run-tests-baseline-decide-shadow.sh"
lw_run batch-failed DRV_CAPTURE=both FAKE_OUT='r1,inconclusive:unrunnable|-,-' FAKE_RC=1
lw_check "batch failed: no word replaced, fell back" '[[ "$LW_RC" -eq 0 && "$LW_OUT" == "FELL_BACK=1 OLD_WORD=" ]]'
lw_check "batch failed: the run is decide-vs-old" 'grep -qE "^RUN${T}.*${T}direction=decide-vs-old$" "$LW_LOG"'
lw_check "batch failed: divergence counts no evidence and no unrecorded" \
  'grep -qE "^evidence old-vs-decide: runs=0 " <<<"$LW_DIV" && ! grep -q "unmet unrecorded" <<<"$LW_DIV"'
lw_run nothing-to-batch DRV_CAPTURE=none DRV_NOWORD=1 FAKE_RC=1
lw_check "nothing to batch: no fallback" '[[ "$LW_RC" -eq 0 && "$LW_OUT" == "FELL_BACK=0 OLD_WORD=" ]]'
lw_check "nothing to batch: the run is old-vs-decide" 'grep -qE "^RUN${T}.*${T}direction=old-vs-decide$" "$LW_LOG"'
lw_check "nothing to batch: divergence counts it as evidence" 'grep -qE "^evidence old-vs-decide: runs=1 " <<<"$LW_DIV"'
case_end

echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
