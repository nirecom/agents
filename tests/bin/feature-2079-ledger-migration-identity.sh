#!/usr/bin/env bash
# tests/bin/feature-2079-ledger-migration-identity.sh
# Tests: bin/lib/run-all-parallelism.sh, bin/lib/run-all-durations.sh, bin/lib/run-tests-baseline-ledger.sh
# Tags: TL2, scope:issue-specific, ledger, host-identity, migration, durations, baseline, consolidate, retention, concurrency
# Dispatcher for #2079 n16 (host identity + OS attribute); split from feature-2079-ledger-migration.sh (#2723).
# TL3 gap (what this test does NOT catch):
# - a real Windows host switching between Git Bash, MSYS2 and a Windows update mid-week, or refusing a rename of a file another process holds open (stubbed mv)
# - several real run-all processes migrating or consolidating one shared ~/.claude/run-all at once
# - a real bin/run-tests-baseline run, or a pre-#2079 writer appending, over a real months-old ledger grown by real runs
# Mitigation: WORKFLOW_USER_VERIFIED preflight on a Windows host with an existing ledger.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
unset CLAUDE_CODE_SESSION_ID RUN_ALL_CACHE_DIR
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2079-ledger-migration/_lib.sh"
for part in "$LM_PARTS"/*-cases.sh; do . "$part"; done

case_begin "n16-windows-one-key" "bin/lib/run-all-parallelism.sh"
run_identity_windows_cases
case_end

case_begin "n16-other-os-unchanged" "bin/lib/run-all-parallelism.sh"
run_identity_other_os_cases
case_end

case_begin "n16-os-attribute" "bin/lib/run-all-parallelism.sh"
run_identity_attr_cases
case_end

case_begin "n16-duration-writer-v2" "bin/lib/run-all-durations.sh"
run_identity_writer_cases
case_end

case_begin "n16-baseline-writer-v2" "bin/lib/run-tests-baseline-ledger.sh"
run_identity_baseline_cases
case_end

# #3071 C2(b) read side: fail-guard-only is a fail only layer 3's guard-only reading made. The writer accepts
# exactly that word; every reader sees it as fail while layer 3 is live and drops it otherwise, so the key
# falls back to its older valid row (or to nothing) instead of reusing a reading a kill switch turned off.
# The child plants rows with explicit epochs into its own segment, so newest-first never ties on one second.
cat > "$LM_TMP/fgo-child.sh" <<'FGO'
set -uo pipefail
. "$FGO_ROOT/bin/lib/run-tests-baseline-ledger.sh" || exit 98
[ "$1" = "live" ] && { . "$FGO_ROOT/bin/lib/run-tests-baseline-live.sh" || exit 98; }
[ "${2:-}" = "failed-base" ] && RTB_LIVE_FAILED_BASE=1
rtb_ledger_append abcdef0 tests/acc.sh fail-guard-only
rtb_ledger_append abcdef0 tests/near1.sh fail-guard
rtb_ledger_append abcdef0 tests/near2.sh fail-guard-only-x
seg="$RTB_LEDGER_SEGMENT"; now=$(date +%s); fp="$(printf 'a%.0s' $(seq 64))"
row() { printf 'v3\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$RUN_ALL_DUR_HOST_TOKEN" "$2" "$3" "$4" "$5" "$RUN_ALL_DUR_OS_ATTR" >> "$seg"; }
row abcdef1 tests/a.sh pass - $((now - 200))
row abcdef1 tests/a.sh fail-guard-only - $((now - 100))
row abcdef2 tests/b.sh fail-guard-only - $((now - 100))
row abcdef3 tests/c.sh pass - $((now - 200))
row abcdef3 tests/c.sh fail-guard-only "$fp" $((now - 100))
printf 'acc=%s\n' "$(awk -F '\t' '$4 == "tests/acc.sh" { print $5 }' "$seg")"
printf 'near=%s\n' "$(awk -F '\t' '$4 ~ /near/' "$seg" | wc -l | tr -d ' ')"
printf 'same_a=%s\n' "$(rtb_ledger_lookup_same_base abcdef1 tests/a.sh | cut -f1)"
printf 'same_b=%s\n' "$(rtb_ledger_lookup_same_base abcdef2 tests/b.sh | cut -f1)"
printf 'scan_b=%s\n' "$(rtb_ledger_scan "" tests/b.sh 0 | cut -f3 | tr '\n' ' ')"
printf 'inh_c=%s\n' "$(rtb_ledger_lookup_inheritable tests/c.sh | tr '\n' ' ')"
printf 'inhfp_c=%s\n' "$(rtb_ledger_lookup_inheritable_fp tests/c.sh | tr '\t\n' ': ')"
printf 'fp=%s\n' "$fp"
FGO

case_begin "c2b-fail-guard-only-read-by-layer-3" "bin/lib/run-tests-baseline-ledger.sh"
# label | lib set | switch (UNSET = unset) | extra | live reading expected (1 = read as fail)
for spec in "alone|alone|UNSET|-|0" "default|live|UNSET|-|1" "on|live|on|-|1" "old4|live|old=4|-|1" \
  "off|live|off|-|0" "old3|live|old=3|-|0" "old2,3|live|old=2,3|-|0" "failed-base|live|UNSET|failed-base|0"; do
  IFS='|' read -r lbl libs sw extra go <<< "$spec"
  c="$(lm_cache)"
  if [ "$sw" = "UNSET" ]; then swenv=(-u RUN_TESTS_BASELINE_DECIDE_LIVE); else swenv=(RUN_TESTS_BASELINE_DECIDE_LIVE="$sw"); fi
  out="$(run_with_timeout 120 env -u RUN_ALL_DUR_REPO_ID -u RUN_ALL_DUR_HOST_TOKEN -u RTB_LIVE_LAYERS_DEFAULT "${swenv[@]}" \
    RUN_ALL_CACHE_DIR="$c" RTB_LEDGER_REPO="$LM_REPO" FGO_ROOT="$SCRIPT_CHECKOUT_ROOT" \
    bash "$LM_TMP/fgo-child.sh" "$libs" "$extra" 2>/dev/null)"
  fp="$(lm_v "$out" fp)"
  ck "c2b/$lbl-append-accepts-fail-guard-only" "fail-guard-only" "$(lm_v "$out" acc)"
  ck "c2b/$lbl-append-rejects-near-words" "0" "$(lm_v "$out" near)"
  if [ "$go" = "1" ]; then
    want="fail|fail|fail |abcdef3 |abcdef3:$fp "
  else
    # Dropped: tests/a.sh falls back to its older pass, tests/b.sh has no row left, tests/c.sh's newest is the pass.
    want="pass||||"
  fi
  ck "c2b/$lbl-readers" "$want" "$(lm_v "$out" same_a)|$(lm_v "$out" same_b)|$(lm_v "$out" scan_b)|$(lm_v "$out" inh_c)|$(lm_v "$out" inhfp_c)"
done
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
