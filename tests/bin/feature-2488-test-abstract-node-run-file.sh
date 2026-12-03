#!/usr/bin/env bash
# tests/bin/feature-2488-test-abstract-node-run-file.sh
# Tests: bin/lib/run-tests-baseline-exec.sh, bin/lib/test-compute-node/local-run-file.sh, bin/test-abstract-node
# Tags: run-tests, baseline, test-abstract-node, test-compute-node, cli, scope:issue-specific, pwsh-not-required, TL2, test-lang-exception:e2e
# #2488 commit 1: rtb_exec_one runs its body in a separate process (bin/test-abstract-node run-file).
# Characterisation cases pin today's return code, RTB_EXEC_* and <logdir>/<i>.* markers; new cases pin
# <logdir>/<i>.rc, the CLI exit code and the unknown-node error (2). Fixture: a copy of bin + hooks/lib
# with a stub get-config-var (RUN_TL3=on), and a base worktree whose stub launcher answers by file name.
# TL3 gap: only bin/run-tests-baseline in a live session runs a real merge-base worktree and real tests.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TAN_ROOT="$(make_tmp)"
readonly TAN_ROOT
harness_isolate "$TAN_ROOT/iso"
trap 'rm -rf "$TAN_ROOT"' EXIT
unset RUN_TL3 TEST_COMPUTE_NODE RUN_ALL_TEST_COMPUTE_NODE CLAUDE_PROJECT_DIR

# Fixture agents dir: bin (lib, the CLI when present) and hooks/lib from this checkout; settings say RUN_TL3=on.
TAN_FX="$TAN_ROOT/fx"
mkdir -p "$TAN_FX/hooks"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$TAN_FX/" || fail "fixture error" "copy of bin failed"
cp -R "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$TAN_FX/hooks/" || fail "fixture error" "copy of hooks/lib failed"
cat >"$TAN_FX/bin/get-config-var" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = RUN_TL3 ]; then echo on; fi
exit 0
EOF
TAN_LIB="$TAN_FX/bin/lib/run-tests-baseline-exec.sh"
TAN_CLI="$TAN_FX/bin/test-abstract-node"

# Base worktree: its launcher answers by the test's file name and records what the pin and the test saw.
TAN_WT="$TAN_ROOT/wt"
mkdir -p "$TAN_WT/bin/lib" "$TAN_WT/tests"
cat >"$TAN_WT/bin/lib/run-all-launch.sh" <<'EOF'
run_all_pin_root_decoy() {
  printf 'PIN_DECOY=%s PIN_TL3=%s\n' "${ROOT_DECOY_DIR-<unset>}" "${RUN_TL3-<unset>}" >"$PWD/pin.seen"
}
run_all_hit_report() { [ -z "${TAN_REPORT_FAIL:-}" ]; }
run_all_exec() {
  RUN_ALL_EXEC_LAUNCHED=1
  printf 'TL3=%s NODE=%s\n' "${RUN_TL3-<unset>}" "${RUN_ALL_TEST_COMPUTE_NODE-<unset>}" >"$2"
  case "${1##*/}" in
    t-pass) RUN_ALL_EXEC_STATE=PASS; return 0 ;;
    t-fail) RUN_ALL_EXEC_STATE=FAIL; return 1 ;;
    t-timeout) RUN_ALL_EXEC_STATE=TIMEOUT; return 124 ;;
    t-unrunnable) RUN_ALL_EXEC_STATE=UNRUNNABLE; RUN_ALL_EXEC_MISSING=no-such-tool; return 79 ;;
    t-hit) RUN_ALL_EXEC_STATE=PASS; RUN_ALL_EXEC_HITS=1; return 0 ;;
    t-reportedhit) RUN_ALL_EXEC_STATE=PASS; TAN_REPORT_FAIL=1; return 0 ;;
    t-unsupported) RUN_ALL_EXEC_LAUNCHED=0; return 78 ;;
    t-nolaunch) RUN_ALL_EXEC_LAUNCHED=0; return 2 ;;
  esac
  return 3
}
EOF

# The probe: <lib> <plain|wrap> <wt> <logdir> <rel>... — one rtb_exec_one per rel in one shell, one line each.
# wrap renames rtb_exec_one by eval and redefines it around the renamed copy, as decide-shadow and live do.
TAN_PROBE="$TAN_ROOT/probe.sh"
cat >"$TAN_PROBE" <<'EOF'
lib="$1" mode="$2" wt="$3" logdir="$4"
shift 4
. "$lib" || exit 98
if [ "$mode" = wrap ]; then
  def="$(declare -f rtb_exec_one)"
  eval "rtb_exec_one_unwrapped${def#rtb_exec_one}"
  rtb_exec_one() { local r=0; rtb_exec_one_unwrapped "$@" || r=$?; return "$r"; }
fi
for rel in "$@"; do
  rtb_exec_one "$wt" "$rel" 20 "$logdir"
  ret=$?
  printf 'RET=%s RC=%s STATE=%s T=%s U=%s D=%s R=%s SEQ=%s\n' "$ret" "$RTB_EXEC_RC" "$RTB_EXEC_STATE" \
    "$RTB_EXEC_TIMEDOUT" "$RTB_EXEC_UNSUPPORTED" "$RTB_EXEC_DECOY" "$RTB_EXEC_UNRUNNABLE" "$RTB_EXEC_SEQ"
done
EOF

# tan_probe <mode> <logdir> <rel>... [-- VAR=val...] — the probe from the base worktree; only the given VAR=val are exported.
tan_probe() {
  local mode="$1" logdir="$2" a
  shift 2
  local -a rels=() envs=()
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do rels+=("$1"); shift; done
  [ "$#" -gt 0 ] && shift
  envs=("$@")
  mkdir -p "$logdir"
  (
    for a in "${envs[@]}"; do export "$a"; done
    cd "$TAN_WT" || exit 97
    run_with_timeout 90 bash "$TAN_PROBE" "$TAN_LIB" "$mode" "$TAN_WT" "$logdir" "${rels[@]}" 2>/dev/null
  )
}

# tan_cli <logdir> <rel> <seq> [VAR=val...] — the CLI run-file directly; prints EXIT=<n>.
tan_cli() {
  local logdir="$1" rel="$2" seq="$3" a
  shift 3
  mkdir -p "$logdir"
  (
    for a in "$@"; do export "$a"; done
    cd "$TAN_WT" || exit 97
    run_with_timeout 90 "$TAN_CLI" run-file --wt "$TAN_WT" --rel "$rel" --timeout 20 --logdir "$logdir" --seq "$seq" >/dev/null 2>&1
    printf 'EXIT=%s\n' "$?"
  )
}

# tan_file <path> — the file's content on one line, or <none>.
tan_file() { if [ -f "$1" ]; then tr -d '\r\n' <"$1"; else printf '<none>'; fi; }

TAN_L="$TAN_ROOT/logs"

case_begin "rtb-exec-one-pass-and-fail-outcomes" "bin/lib/run-tests-baseline-exec.sh"
assert_eq "$(tan_probe plain "$TAN_L/pass" tests/t-pass)" "RET=0 RC=0 STATE=PASS T=0 U=0 D=0 R=0 SEQ=1"
assert_eq "pass state marker: $(tan_file "$TAN_L/pass/1.state")" "pass state marker: PASS"
assert_eq "$(tan_probe plain "$TAN_L/fail" tests/t-fail)" "RET=0 RC=1 STATE=FAIL T=0 U=0 D=0 R=0 SEQ=1"
case_end

case_begin "rtb-exec-one-timeout-and-unrunnable-outcomes" "bin/lib/run-tests-baseline-exec.sh"
assert_eq "$(tan_probe plain "$TAN_L/to" tests/t-timeout)" "RET=0 RC=124 STATE=TIMEOUT T=1 U=0 D=0 R=0 SEQ=1"
assert_eq "timedout marker: $([ -e "$TAN_L/to/1.timedout" ] && echo yes || echo no)" "timedout marker: yes"
assert_eq "$(tan_probe plain "$TAN_L/unr" tests/t-unrunnable)" "RET=0 RC=79 STATE=UNRUNNABLE T=0 U=0 D=0 R=1 SEQ=1"
assert_eq "unrunnable marker: $(tan_file "$TAN_L/unr/1.unrunnable")" "unrunnable marker: no-such-tool"
case_end

case_begin "rtb-exec-one-decoy-hit-turns-green-red" "bin/lib/run-tests-baseline-exec.sh"
assert_eq "$(tan_probe plain "$TAN_L/hit" tests/t-hit)" "RET=0 RC=1 STATE=PASS T=0 U=0 D=1 R=0 SEQ=1"
assert_eq "$(tan_probe plain "$TAN_L/rhit" tests/t-reportedhit)" "RET=0 RC=1 STATE=PASS T=0 U=0 D=1 R=0 SEQ=1"
assert_eq "decoyhit marker: $([ -e "$TAN_L/rhit/1.decoyhit" ] && echo yes || echo no)" "decoyhit marker: yes"
case_end

case_begin "rtb-exec-one-unsupported-and-nolaunch" "bin/lib/run-tests-baseline-exec.sh"
assert_eq "$(tan_probe plain "$TAN_L/uns" tests/t-unsupported)" "RET=0 RC=78 STATE= T=0 U=1 D=0 R=0 SEQ=1"
TAN_R="$(tan_probe plain "$TAN_L/nol" tests/t-nolaunch)"
assert_eq "nolaunch return: ${TAN_R%% *}" "nolaunch return: RET=2"
case_end

case_begin "rtb-exec-one-sequence-advances-per-call" "bin/lib/run-tests-baseline-exec.sh"
TAN_R="$(tan_probe plain "$TAN_L/seq" tests/t-pass tests/t-fail | tr '\n' '|')"
assert_eq "$TAN_R" "RET=0 RC=0 STATE=PASS T=0 U=0 D=0 R=0 SEQ=1|RET=0 RC=1 STATE=FAIL T=0 U=0 D=0 R=0 SEQ=2|"
assert_eq "per-call state markers: $(tan_file "$TAN_L/seq/1.state") $(tan_file "$TAN_L/seq/2.state")" "per-call state markers: PASS FAIL"
case_end

case_begin "rtb-exec-one-writes-rc-file-per-call" "bin/lib/test-compute-node/local-run-file.sh"
# New in #2488: the separate process leaves its exit code in <logdir>/<i>.rc.
tan_probe plain "$TAN_L/rc" tests/t-pass tests/t-fail >/dev/null
assert_eq "rc files: $(tan_file "$TAN_L/rc/1.rc") $(tan_file "$TAN_L/rc/2.rc")" "rc files: 0 1"
case_end

case_begin "rtb-exec-one-eval-wrapped-gives-same-results" "bin/lib/run-tests-baseline-exec.sh"
TAN_R="$(tan_probe wrap "$TAN_L/wrap" tests/t-pass tests/t-timeout tests/t-hit | tr '\n' '|')"
assert_eq "$TAN_R" "RET=0 RC=0 STATE=PASS T=0 U=0 D=0 R=0 SEQ=1|RET=0 RC=124 STATE=TIMEOUT T=1 U=0 D=0 R=0 SEQ=2|RET=0 RC=1 STATE=PASS T=0 U=0 D=1 R=0 SEQ=3|"
TAN_R="$(tan_probe wrap "$TAN_L/wrap-nol" tests/t-nolaunch)"
assert_eq "wrapped nolaunch return: ${TAN_R%% *}" "wrapped nolaunch return: RET=2"
case_end

case_begin "rtb-exec-one-carries-settings-and-decoy-into-the-run" "bin/lib/test-compute-node/local-run-file.sh"
# RUN_TL3 comes only from the fixture settings (the caller's is unset); the caller's exported ROOT_DECOY_DIR reaches the pin.
rm -f "$TAN_WT/pin.seen"
tan_probe plain "$TAN_L/carry" tests/t-pass -- "ROOT_DECOY_DIR=$TAN_ROOT/decoy-x" >/dev/null
TAN_OUT="$(tan_file "$TAN_L/carry/1.out")"
assert_eq "test RUN_TL3: ${TAN_OUT%% NODE=*}" "test RUN_TL3: TL3=on"
assert_eq "pin saw: $(tan_file "$TAN_WT/pin.seen")" "pin saw: PIN_DECOY=$TAN_ROOT/decoy-x PIN_TL3=on"
case_end

case_begin "rtb-exec-one-unknown-node-returns-2" "bin/lib/run-tests-baseline-exec.sh"
# New in #2488: TEST_COMPUTE_NODE names no node, so nothing runs and the wrapper returns 2.
TAN_R="$(tan_probe plain "$TAN_L/nope" tests/t-pass -- TEST_COMPUTE_NODE=nope)"
assert_eq "unknown node return: ${TAN_R%% *}" "unknown node return: RET=2"
assert_eq "unknown node ran nothing: $(tan_file "$TAN_L/nope/1.state")" "unknown node ran nothing: <none>"
case_end

case_begin "cli-run-file-passes-exit-code-and-writes-markers" "bin/test-abstract-node"
assert_eq "pass $(tan_cli "$TAN_L/cli" tests/t-pass 4)" "pass EXIT=0"
assert_eq "seq 4 markers: $(tan_file "$TAN_L/cli/4.state") rc=$(tan_file "$TAN_L/cli/4.rc")" "seq 4 markers: PASS rc=0"
assert_eq "local node tag seen by the test: $(tan_file "$TAN_L/cli/4.out")" "local node tag seen by the test: TL3=on NODE=local"
tan_cli "$TAN_L/cli" tests/t-fail 5 >/dev/null
assert_eq "seq 5 markers: $(tan_file "$TAN_L/cli/5.state") rc=$(tan_file "$TAN_L/cli/5.rc")" "seq 5 markers: FAIL rc=1"
case_end

case_begin "cli-run-file-unknown-node-exits-2" "bin/test-abstract-node"
assert_eq "unknown node $(tan_cli "$TAN_L/cli-nope" tests/t-pass 1 TEST_COMPUTE_NODE=nope)" "unknown node EXIT=2"
assert_eq "unknown node state: $(tan_file "$TAN_L/cli-nope/1.state")" "unknown node state: <none>"
case_end

[ "$FAIL" -eq 0 ]
